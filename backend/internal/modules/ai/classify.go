package ai

import (
	"encoding/json"
	"regexp"
	"strconv"
	"strings"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"

	"github.com/gin-gonic/gin"
)

const maxCategoryItems = 64

// Older clients appended payment details to the description, and used order
// numbers as keys. Keep the provider's identifiers local to this one request.
var categoryPrivateText = regexp.MustCompile(
	`(?i)(?:订单号?|交易单号|交易号|流水号|支付方式|收/付款方式|尾号)\s*[:：#]?\s*[^·，,\s]*` +
		`|[^·，,\s]*(?:银行|储蓄卡|借记卡|信用卡|卡[(（]|花呗|零钱|余额|白条|微信支付|支付宝|银联|财付通)[^·，,\s]*` +
		`|[a-z0-9._%+-]+@[a-z0-9.-]+|[a-z0-9_-]*\p{N}[a-z0-9_-]*`,
)

func providerItems(items []categoryItem) []categoryItem {
	out := make([]categoryItem, len(items))
	for i, item := range items {
		text := strings.ReplaceAll(item.Text, item.RowKey, " ")
		text = strings.Trim(categoryPrivateText.ReplaceAllString(text, " "), " ·，,\t\n")
		if text == "" {
			text = "无描述"
		}
		out[i] = categoryItem{RowKey: "row-" + strconv.Itoa(i+1), Text: text}
	}
	return out
}

type categoryItem struct {
	RowKey string `json:"row_key"`
	Text   string `json:"text"`
}

type categoryRequest struct {
	Type  string         `json:"type"`
	Items []categoryItem `json:"items"`
}

type categorySuggestion struct {
	RowKey       string  `json:"row_key"`
	CategoryID   int64   `json:"category_id"`
	CategoryName string  `json:"category_name"`
	Confidence   float64 `json:"confidence"`
}

type modelCategorySuggestion struct {
	RowKey       string  `json:"row_key"`
	CategoryID   int64   `json:"category_id"`
	CategoryName string  `json:"category_name"`
	Confidence   float64 `json:"confidence"`
}

func categoryPrompt(typ string, items []categoryItem, cats []choice) string {
	var b strings.Builder
	b.WriteString("只根据给定的类别白名单为账单文本分类。只返回 JSON 数组，不要解释或 Markdown。")
	b.WriteString("每项格式为 {row_key, category_id, confidence}，category_id 必须来自白名单，confidence 为 0 到 1。收支类型：")
	b.WriteString(typ)
	b.WriteString("。类别白名单：")
	data, _ := json.Marshal(cats)
	b.Write(data)
	b.WriteString("。待分类项目：")
	data, _ = json.Marshal(items)
	b.Write(data)
	return b.String()
}

func parseCategorySuggestions(raw string, items []categoryItem, cats []choice) []categorySuggestion {
	allowed := map[int64]choice{}
	byName := map[string]choice{}
	for _, cat := range cats {
		allowed[cat.ID] = cat
		byName[cat.Name] = cat
	}
	var model []modelCategorySuggestion
	if json.Unmarshal([]byte(cleanJSONResponse(raw)), &model) != nil {
		var envelope struct {
			Suggestions []modelCategorySuggestion `json:"suggestions"`
		}
		if json.Unmarshal([]byte(cleanJSONResponse(raw)), &envelope) != nil {
			return []categorySuggestion{}
		}
		model = envelope.Suggestions
	}
	validRows := map[string]struct{}{}
	for _, item := range items {
		validRows[item.RowKey] = struct{}{}
	}
	seen := map[string]struct{}{}
	out := make([]categorySuggestion, 0, len(model))
	for _, item := range model {
		if _, ok := validRows[item.RowKey]; !ok {
			continue
		}
		if _, ok := seen[item.RowKey]; ok {
			continue
		}
		cat, ok := allowed[item.CategoryID]
		if !ok && item.CategoryName != "" {
			cat, ok = byName[item.CategoryName]
		}
		if !ok {
			continue
		}
		confidence := item.Confidence
		if confidence < 0 {
			confidence = 0
		}
		if confidence > 1 {
			confidence = 1
		}
		out = append(out, categorySuggestion{
			RowKey: item.RowKey, CategoryID: cat.ID, CategoryName: cat.Name, Confidence: confidence,
		})
		seen[item.RowKey] = struct{}{}
	}
	return out
}

func classifyCategories(c *httpx.C) (any, error) {
	b, err := httpx.Bind[categoryRequest](c)
	if err != nil || !httpx.In(b.Type, "expense income") || len(b.Items) == 0 || len(b.Items) > maxCategoryItems {
		return nil, errs.Invalid()
	}
	seen := map[string]bool{}
	for i := range b.Items {
		b.Items[i].RowKey = strings.TrimSpace(b.Items[i].RowKey)
		b.Items[i].Text = strings.TrimSpace(b.Items[i].Text)
		if b.Items[i].RowKey == "" || seen[b.Items[i].RowKey] || b.Items[i].Text == "" || len([]rune(b.Items[i].Text)) > 512 {
			return nil, errs.Invalid()
		}
		seen[b.Items[i].RowKey] = true
	}
	enabled, err := isAIEnabled(c.Q)
	if err != nil {
		return nil, err
	}
	if !enabled {
		return gin.H{"available": false, "suggestions": []categorySuggestion{}, "message": "AI 功能已关闭"}, nil
	}
	cats, err := db.Select[choice](c.Q, "select id,name from categories where type=? order by sort_order,id", b.Type)
	if err != nil {
		return nil, err
	}
	rows, err := db.Select[Provider](c.Q, "select * from providers where is_default=1 order by id limit 1")
	if err != nil {
		return nil, err
	}
	if len(cats) == 0 {
		return gin.H{"available": false, "suggestions": []categorySuggestion{}}, nil
	}
	if len(rows) == 0 {
		return gin.H{"available": false, "suggestions": []categorySuggestion{}, "message": "尚未配置默认 AI 服务商"}, nil
	}
	if !rows[0].AllowDataUpload {
		return gin.H{"available": false, "suggestions": []categorySuggestion{}, "message": "请先允许将账单文本发送给默认 AI 服务商"}, nil
	}
	if err = decryptProvider(c.Q, &rows[0]); err != nil {
		return gin.H{"available": false, "suggestions": []categorySuggestion{}, "message": "AI 服务商密钥无法解密，请检查 LEDGER_ENCRYPTION_KEY"}, nil
	}
	items := providerItems(b.Items)
	raw, errMsg, ok := callWithTimeout(c, rows[0], quick{}, categoryPrompt(b.Type, items, cats), classifyTimeout)
	if !ok {
		return gin.H{"available": false, "suggestions": []categorySuggestion{}, "message": errMsg}, nil
	}
	keys := make(map[string]string, len(items))
	for i, item := range items {
		keys[item.RowKey] = b.Items[i].RowKey
	}
	suggestions := parseCategorySuggestions(raw, items, cats)
	for i := range suggestions {
		suggestions[i].RowKey = keys[suggestions[i].RowKey]
	}
	return gin.H{"available": true, "suggestions": suggestions}, nil
}
