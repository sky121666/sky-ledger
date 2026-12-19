package ai

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"time"

	"sky-ledger/internal/platform/httpx"

	"github.com/gin-gonic/gin"
)

func call(c *httpx.C, r Provider, b quick, text string) (string, bool) {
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
		return "", false
	}
	req, e := http.NewRequestWithContext(c.Request.Context(), "POST", base+"/chat/completions", bytes.NewReader(raw))
	if e != nil {
		return "", false
	}
	req.Header.Set("Content-Type", "application/json")
	key := r.APIKey
	if key != "" {
		req.Header.Set("Authorization", "Bearer "+key)
	}
	client := http.Client{Timeout: 12 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	res, e := client.Do(req)
	if e != nil {
		return "", false
	}
	defer res.Body.Close()
	var data struct {
		Choices []struct{ Message struct{ Content string } }
	}
	if res.StatusCode/100 != 2 || json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(&data) != nil || len(data.Choices) == 0 {
		return "", false
	}
	s := data.Choices[0].Message.Content
	return s, s != "" && (key == "" || !strings.Contains(s, key))
}

func parse(s string, d *Draft) bool {
	var v struct {
		Type   string
		Amount int64  `json:"amount_cents"`
		Date   string `json:"occurred_on"`
		Remark string
	}
	s = strings.TrimSpace(strings.TrimSuffix(strings.TrimPrefix(strings.TrimSpace(s), "```json"), "```"))
	if json.Unmarshal([]byte(s), &v) != nil || v.Amount <= 0 || !httpx.In(v.Type, "income expense transfer") {
		return false
	}
	if _, e := httpx.Date(v.Date, time.DateOnly); e != nil {
		return false
	}
	if v.Type != d.Type {
		d.SuggestedCategoryID = nil
		d.SuggestedCategoryName = ""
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
