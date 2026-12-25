package ai

import (
	"encoding/json"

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
