package ai

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"strings"
	"time"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/httpx"

	"github.com/gin-gonic/gin"
)

const (
	probeTimeout      = 20 * time.Second
	quickTextTimeout  = 20 * time.Second
	quickImageTimeout = 30 * time.Second
	classifyTimeout   = 45 * time.Second
)

type catOption struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
	Type string `json:"type"`
}

// ParseQuickInput runs local regex parsing and optionally enhances with the default AI provider.
func ParseQuickInput(c *httpx.C, b quick) (string, Draft, error) {
	d, e := Local(c, b.Text)
	if e != nil {
		return "local", d, e
	}
	source := "local"
	rows, e := db.Select[Provider](c.Q, "select * from providers where is_default=1 order by id limit 1")
	if e != nil {
		return source, d, e
	}
	if len(rows) > 0 && rows[0].AllowDataUpload {
		if err := decryptProvider(c.Q, &rows[0]); err != nil {
			return source, d, nil
		}
		cats, _ := db.Select[catOption](c.Q, "select id,name,type from categories order by sort_order,id")
		if cats == nil {
			cats = []catOption{}
		}
		catJSON, _ := json.Marshal(cats)
		prompt := "今天是" + c.Today() + "，提取账单，只返回 JSON，字段 type(expense/income/transfer), amount_cents(整数分), occurred_on(YYYY-MM-DD), remark, category_id(可选，从同类型类别白名单选匹配的 id，转账填 null)。类别白名单：" + string(catJSON) + "。输入：" + b.Text
		timeout := quickTextTimeout
		if b.ImageBase64 != "" {
			timeout = quickImageTimeout
		}
		v, _, ok := callWithTimeout(c, rows[0], b, prompt, timeout)
		if ok && parse(v, &d, cats) {
			source = "ai"
		}
	}
	return source, d, nil
}

// ParseQuickText parses natural language quick-entry text without an image attachment.
func ParseQuickText(c *httpx.C, text string) (string, Draft, error) {
	return ParseQuickInput(c, quick{Text: text})
}

func safeCallError(err error) string {
	if strings.Contains(err.Error(), "被拦截") {
		return "服务商地址被拦截，请开启允许访问本机或内网地址"
	}
	var netErr net.Error
	if errors.Is(err, context.DeadlineExceeded) || (errors.As(err, &netErr) && netErr.Timeout()) {
		return "请求 AI 服务商超时"
	}
	return "无法连接 AI 服务商"
}

func callWithTimeout(c *httpx.C, r Provider, b quick, text string, timeout time.Duration) (string, string, bool) {
	base := strings.TrimRight(r.BaseURL, "/")
	var input any = text
	if img := b.ImageBase64; img != "" {
		mime := b.MimeType
		if mime == "" {
			mime = "image/jpeg"
		}
		input = []gin.H{{"type": "text", "text": text}, {"type": "image_url", "image_url": gin.H{"url": "data:" + mime + ";base64," + img}}}
	}
	body := gin.H{"model": r.Model, "messages": []gin.H{{"role": "user", "content": input}}}
	raw, e := json.Marshal(body)
	if e != nil {
		return "", "AI 服务商请求构造失败", false
	}
	req, e := http.NewRequestWithContext(c.Request.Context(), "POST", base+"/chat/completions", bytes.NewReader(raw))
	if e != nil {
		return "", "AI 服务商地址无效", false
	}
	req.Header.Set("Content-Type", "application/json")
	key := r.APIKey
	if key != "" {
		req.Header.Set("Authorization", "Bearer "+key)
	}
	res, e := aiHTTPClientWithTimeout(r.AllowPrivateIP, timeout).Do(req)
	if e != nil {
		return "", safeCallError(e), false
	}
	defer res.Body.Close()
	switch res.StatusCode {
	case http.StatusUnauthorized, http.StatusForbidden:
		return "", "服务商密钥无效", false
	case http.StatusNotFound:
		return "", "模型或服务地址不存在", false
	case http.StatusTooManyRequests:
		return "", "服务商请求限流，请稍后重试", false
	}
	if res.StatusCode/100 != 2 {
		return "", "AI 服务商返回异常", false
	}
	var data struct {
		Choices []struct {
			Message struct {
				Content any `json:"content"`
			} `json:"message"`
		} `json:"choices"`
	}
	if json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(&data) != nil || len(data.Choices) == 0 {
		return "", "AI 服务商未返回有效内容", false
	}
	s := extractMessageContent(data.Choices[0].Message.Content)
	if strings.TrimSpace(s) == "" || (key != "" && strings.Contains(s, key)) {
		return "", "AI 服务商未返回有效内容", false
	}
	return s, "", true
}

func parse(s string, d *Draft, cats []catOption) bool {
	var v struct {
		Type         string `json:"type"`
		Amount       int64  `json:"amount_cents"`
		Date         string `json:"occurred_on"`
		Remark       string `json:"remark"`
		CategoryID   *int64 `json:"category_id"`
		CategoryName string `json:"category_name"`
	}
	cleaned := cleanJSONResponse(s)
	if json.Unmarshal([]byte(cleaned), &v) != nil || v.Amount <= 0 || !httpx.In(v.Type, "income expense transfer") {
		return false
	}
	if _, e := httpx.Date(v.Date, time.DateOnly); e != nil {
		return false
	}
	if v.Type == "transfer" {
		d.SuggestedCategoryID = nil
		d.SuggestedCategoryName = ""
	} else {
		var matched *catOption
		if v.CategoryID != nil {
			for i := range cats {
				if cats[i].Type == v.Type && cats[i].ID == *v.CategoryID {
					matched = &cats[i]
					break
				}
			}
		}
		if matched == nil && strings.TrimSpace(v.CategoryName) != "" {
			name := strings.TrimSpace(v.CategoryName)
			for i := range cats {
				if cats[i].Type == v.Type && cats[i].Name == name {
					matched = &cats[i]
					break
				}
			}
		}
		if matched != nil {
			id := matched.ID
			d.SuggestedCategoryID = &id
			d.SuggestedCategoryName = matched.Name
		} else if v.Type != d.Type {
			d.SuggestedCategoryID = nil
			d.SuggestedCategoryName = ""
		}
	}
	d.Type = v.Type
	d.AmountCents = v.Amount
	d.OccurredOn = v.Date
	if v.Remark != "" {
		d.Remark = v.Remark
	}
	d.Confidence = 0.9
	return true
}
