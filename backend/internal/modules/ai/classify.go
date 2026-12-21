package ai

import (
	"encoding/json"
	"strings"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"

	"github.com/gin-gonic/gin"
)

const maxCategoryItems = 64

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
	for i := range b.Items {
		b.Items[i].RowKey = strings.TrimSpace(b.Items[i].RowKey)
		b.Items[i].Text = strings.TrimSpace(b.Items[i].Text)
		if b.Items[i].RowKey == "" || b.Items[i].Text == "" || len([]rune(b.Items[i].Text)) > 512 {
			return nil, errs.Invalid()
		}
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
	raw, errMsg, ok := callWithTimeout(c, rows[0], quick{}, categoryPrompt(b.Type, b.Items, cats), classifyTimeout)
	if !ok {
		return gin.H{"available": false, "suggestions": []categorySuggestion{}, "message": errMsg}, nil
	}
	return gin.H{"available": true, "suggestions": parseCategorySuggestions(raw, b.Items, cats)}, nil
}
