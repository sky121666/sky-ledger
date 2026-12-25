package ai

import (
	"encoding/json"
	"strings"
	"unicode/utf8"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"

	"github.com/gin-gonic/gin"
)

type proposedCategory struct {
	Name string `json:"name"`
	Icon string `json:"icon"`
	Type string `json:"type"`
}

type ruleProposal struct {
	Pattern                   string            `json:"pattern"`
	Field                     string            `json:"field"`
	Mode                      string            `json:"mode"`
	Type                      string            `json:"type"`
	CategoryID                int64             `json:"category_id"`
	CategoryName              string            `json:"category_name"`
	NewCategory               *proposedCategory `json:"new_category"`
	Confidence                float64           `json:"confidence"`
	Reason                    string            `json:"reason"`
	MatchedUncategorizedCount int               `json:"matched_uncategorized_count"`
	MatchedTotalCount         int               `json:"matched_total_count"`
	SampleRemarks             []string          `json:"sample_remarks"`
}

type analyzeRulesRequest struct {
	UseAI               *bool `json:"use_ai"`
	AllowCreateCategory *bool `json:"allow_create_category"`
}

type modelRuleSuggestion struct {
	Pattern         string  `json:"pattern"`
	Field           string  `json:"field"`
	Mode            string  `json:"mode"`
	Type            string  `json:"type"`
	CategoryID      int64   `json:"category_id"`
	CategoryName    string  `json:"category_name"`
	NewCategoryName string  `json:"new_category_name"`
	NewCategoryIcon string  `json:"new_category_icon"`
	Confidence      float64 `json:"confidence"`
	Reason          string  `json:"reason"`
}

func ruleAnalysisPrompt(clusters []ruleCluster, cats []catOption, allowCreate bool) string {
	var b strings.Builder
	b.WriteString("你是个人记账分类规则分析助手。根据给定脱敏商户/摘要聚类和已有分类列表，归纳准确的商户自动分类规则。")
	b.WriteString("只返回 JSON 数组，不要解释或 Markdown。每项格式：")
	b.WriteString("{pattern, field, mode, type, category_id, new_category_name, new_category_icon, confidence, reason}。")
	b.WriteString("约束：pattern 必须是简洁通用关键词(2-24字)，field 取 merchant 或 description，mode 取 contains 或 exact，type 取 expense 或 income，confidence 为 0-1，reason 不超过 20 字。")
	if allowCreate {
		b.WriteString("优先使用已有 category_id；确实没有合适分类时，category_id 填 0，填写简洁中文 new_category_name(2-6字) 和 new_category_icon（可选：utensils,car,shopping-bag,home,stethoscope,gamepad-2,graduation-cap,coffee,briefcase,gift,trending-up,paw-print,package,dumbbell,zap,plane,smartphone,book-open,tv,sparkles,tag）。")
	} else {
		b.WriteString("严禁创建新分类，category_id 必须来自已有分类列表且 type 必须一致，new_category_name 留空。")
	}
	b.WriteString("已有分类：")
	data, _ := json.Marshal(cats)
	b.Write(data)
	b.WriteString("。待分析聚类：")
	type safeCluster struct {
		Pattern string   `json:"pattern"`
		Type    string   `json:"type"`
		Field   string   `json:"field"`
		Uncat   int      `json:"uncategorized"`
		Total   int      `json:"total"`
		Samples []string `json:"samples"`
	}
	safe := make([]safeCluster, len(clusters))
	for i, cl := range clusters {
		safe[i] = safeCluster{Pattern: cl.Pattern, Type: cl.Type, Field: cl.Field, Uncat: cl.UncategorizedCount, Total: cl.TotalCount, Samples: cl.Samples}
	}
	data, _ = json.Marshal(safe)
	b.Write(data)
	return b.String()
}

func parseAIRuleProposals(raw string, cats []catOption, existing []existingRuleRow, allowCreate bool) []ruleProposal {
	var parsed []modelRuleSuggestion
	cleaned := cleanJSONResponse(raw)
	if json.Unmarshal([]byte(cleaned), &parsed) != nil {
		var env struct {
			Proposals []modelRuleSuggestion `json:"proposals"`
		}
		if json.Unmarshal([]byte(cleaned), &env) != nil {
			return nil
		}
		parsed = env.Proposals
	}
	catByID := map[int64]catOption{}
	for _, cat := range cats {
		catByID[cat.ID] = cat
	}
	dupRule := map[string]bool{}
	for _, r := range existing {
		dupRule[r.Type+"|"+r.Field+"|"+r.Mode+"|"+strings.ToLower(strings.TrimSpace(r.Pattern))] = true
	}
	seen := map[string]bool{}
	out := make([]ruleProposal, 0, len(parsed))
	for _, item := range parsed {
		pattern := strings.TrimSpace(item.Pattern)
		if pattern == "" || utf8.RuneCountInString(pattern) < 2 || utf8.RuneCountInString(pattern) > 120 || strings.ContainsRune(pattern, 0) {
			continue
		}
		if item.Type != "expense" && item.Type != "income" {
			continue
		}
		field := item.Field
		if field != "merchant" && field != "description" {
			field = "description"
		}
		mode := item.Mode
		if mode != "exact" && mode != "contains" {
			mode = "contains"
		}
		sig := item.Type + "|" + field + "|" + mode + "|" + strings.ToLower(pattern)
		if dupRule[sig] || seen[sig] {
			continue
		}
		p := ruleProposal{
			Pattern:    pattern,
			Field:      field,
			Mode:       mode,
			Type:       item.Type,
			Confidence: item.Confidence,
			Reason:     strings.TrimSpace(item.Reason),
		}
		if item.Confidence < 0 {
			p.Confidence = 0
		} else if item.Confidence > 1 {
			p.Confidence = 1
		}
		if cat, ok := catByID[item.CategoryID]; ok && cat.Type == item.Type {
			p.CategoryID, p.CategoryName = cat.ID, cat.Name
		} else if name := strings.TrimSpace(item.NewCategoryName); name != "" {
			if ec, ok := findCategoryByName(cats, item.Type, name); ok {
				p.CategoryID, p.CategoryName = ec.ID, ec.Name
			} else if allowCreate && utf8.RuneCountInString(name) <= 24 {
				p.CategoryName, p.NewCategory = name, &proposedCategory{Name: name, Icon: sanitizeCategoryIcon(item.NewCategoryIcon), Type: item.Type}
			} else {
				continue
			}
		} else if ec, ok := findCategoryByName(cats, item.Type, item.CategoryName); ok && strings.TrimSpace(item.CategoryName) != "" {
			p.CategoryID, p.CategoryName = ec.ID, ec.Name
		} else {
			continue
		}
		if p.Reason == "" {
			p.Reason = "AI 语义归纳"
		}
		seen[sig] = true
		out = append(out, p)
		if len(out) >= 30 {
			break
		}
	}
	return out
}

func hydrateProposalStats(proposals []ruleProposal, txs []ruleTxRow) []ruleProposal {
	out := make([]ruleProposal, 0, len(proposals))
	for _, p := range proposals {
		r := existingRuleRow{Field: p.Field, Mode: p.Mode, Pattern: p.Pattern, Type: p.Type, Enabled: true}
		var uncat, total int
		samples := []string{}
		for _, tx := range txs {
			if !ruleMatchesText(r, tx.Type, tx.Remark) {
				continue
			}
			total++
			if tx.CategoryID == nil {
				uncat++
			}
			if s, _ := cleanMerchantText(tx.Remark); len(samples) < 3 && s != "" && !containsStr(samples, s) {
				samples = append(samples, s)
			}
		}
		p.MatchedUncategorizedCount, p.MatchedTotalCount, p.SampleRemarks = uncat, total, samples
		if total > 0 || uncat > 0 {
			out = append(out, p)
		}
	}
	return out
}

func containsStr(list []string, target string) bool {
	for _, v := range list {
		if v == target {
			return true
		}
	}
	return false
}

func readRulePrefs(q db.Query) (useAI bool, allowCreate bool) {
	var raw string
	if q.QueryRow("select body from preferences limit 1").Scan(&raw) != nil {
		return false, false
	}
	var p struct {
		AIAutoClassify       bool `json:"ai_auto_classify"`
		AIAutoCreateCategory bool `json:"ai_auto_create_category"`
	}
	if json.Unmarshal([]byte(raw), &p) != nil {
		return false, false
	}
	return p.AIAutoClassify, p.AIAutoCreateCategory
}

func analyzeRules(c *httpx.C) (any, error) {
	c.Header("Cache-Control", "private, no-store")
	enabled, err := isAIEnabled(c.Q)
	if err != nil {
		return nil, err
	}
	if !enabled {
		return nil, errs.Forbidden("AI 功能已关闭")
	}
	b, err := httpx.Bind[analyzeRulesRequest](c)
	if err != nil {
		return nil, errs.Invalid()
	}
	prefUseAI, prefAllowCreate := readRulePrefs(c.Q)
	useAI := prefUseAI
	if b.UseAI != nil {
		useAI = *b.UseAI
	}
	allowCreate := prefAllowCreate
	if b.AllowCreateCategory != nil {
		allowCreate = *b.AllowCreateCategory
	}

	cats, err := db.Select[catOption](c.Q, "select id,name,type from categories order by sort_order,id")
	if err != nil {
		return nil, err
	}
	rules, err := db.Select[existingRuleRow](c.Q, "select field,mode,pattern,type,enabled from category_rules")
	if err != nil {
		return nil, err
	}
	txs, err := db.Select[ruleTxRow](c.Q, `select t.id,t.type,t.category_id,t.remark from transactions t
		where t.type in ('income','expense') and t.refund_of_id is null and t.remark<>''
		and not exists(select 1 from transaction_splits s where s.transaction_id=t.id)
		order by case when t.category_id is null then 0 else 1 end, t.id desc limit 500`)
	if err != nil {
		return nil, err
	}
	var uncatTotal int
	for _, tx := range txs {
		if tx.CategoryID == nil {
			uncatTotal++
		}
	}
	clusters := buildRuleClusters(txs, rules)
	if len(clusters) == 0 {
		return gin.H{
			"source":                "local",
			"analyzed_transactions": len(txs),
			"uncategorized_count":   uncatTotal,
			"proposals":             []ruleProposal{},
		}, nil
	}

	source := "local"
	var msg string
	var proposals []ruleProposal
	if useAI {
		rows, err := db.Select[Provider](c.Q, "select * from providers where is_default=1 order by id limit 1")
		switch {
		case err != nil || len(rows) == 0:
			msg = "未配置默认 AI 服务商，已使用本地智能归类"
		case !rows[0].AllowDataUpload:
			msg = "默认 AI 服务商未允许发送账单，已使用本地智能归类"
		case decryptProvider(c.Q, &rows[0]) != nil:
			msg = "AI 服务商密钥无法解密，已使用本地智能归类"
		default:
			raw, errMsg, ok := callWithTimeout(c, rows[0], quick{}, ruleAnalysisPrompt(clusters, cats, allowCreate), classifyTimeout)
			if !ok {
				msg = errMsg + "，已降级本地智能归类"
			} else if parsed := parseAIRuleProposals(raw, cats, rules, allowCreate); len(parsed) > 0 {
				proposals = hydrateProposalStats(parsed, txs)
				if len(proposals) > 0 {
					source = "ai"
				} else {
					msg = "外部模型未返回匹配账单的规则，已使用本地智能归类"
				}
			} else {
				msg = "外部模型返回为空，已使用本地智能归类"
			}
		}
	}
	if len(proposals) == 0 {
		proposals = hydrateProposalStats(suggestRulesLocally(clusters, cats, allowCreate), txs)
	}
	res := gin.H{
		"source":                source,
		"analyzed_transactions": len(txs),
		"uncategorized_count":   uncatTotal,
		"proposals":             proposals,
	}
	if msg != "" {
		res["message"] = msg
	}
	return res, nil
}
