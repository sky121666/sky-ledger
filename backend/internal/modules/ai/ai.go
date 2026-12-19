package ai

import (
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	. "personal-ledger/internal/platform/httpx"
	"strings"
	"time"
)

func Public(r M) M {
	key := Str(r["api_key"])
	delete(r, "api_key")
	r["has_api_key"] = key != ""
	preview := ""
	if key != "" {
		preview = "sk-***"
		if len(key) > 8 {
			preview += key[len(key)-4:]
		}
	}
	r["api_key_preview"] = preview
	return r
}
func call(c *C, r M, text string) (string, bool) {
	base := strings.TrimRight(Str(r["base_url"]), "/")
	var input any = text
	if img := Str(c.B["image_base64"]); img != "" {
		mime := Str(c.B["mime_type"])
		if mime == "" {
			mime = "image/jpeg"
		}
		input = []M{{"type": "text", "text": text}, {"type": "image_url", "image_url": M{"url": "data:" + mime + ";base64," + img}}}
	}
	body := M{"model": r["model"], "messages": []M{{"role": "user", "content": input}}}
	req, e := http.NewRequestWithContext(c.Request.Context(), "POST", base+"/chat/completions", strings.NewReader(JSON(body)))
	if e != nil {
		return "", false
	}
	req.Header.Set("Content-Type", "application/json")
	key := Str(r["api_key"])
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
func parse(s string, d M) (ok bool) {
	defer func() {
		if recover() != nil {
			ok = false
		}
	}()
	var v struct {
		Type   string
		Amount int64  `json:"amount_cents"`
		Date   string `json:"occurred_on"`
		Remark string
	}
	s = strings.TrimSpace(strings.TrimSuffix(strings.TrimPrefix(strings.TrimSpace(s), "```json"), "```"))
	if json.Unmarshal([]byte(s), &v) != nil || v.Amount <= 0 || !In(v.Type, "income expense transfer") {
		return false
	}
	Date(v.Date, time.DateOnly)
	if v.Type != d["type"] {
		d["suggested_category_id"] = nil
		d["suggested_category_name"] = ""
	}
	d["type"] = v.Type
	d["amount_cents"] = v.Amount
	d["occurred_on"] = v.Date
	if v.Remark != "" {
		d["remark"] = v.Remark
	}
	d["confidence"] = 0.9
	return true
}
func Register(a API) {
	const path = "/ai/providers"
	a.Route("GET", path, func(c *C) any {
		r := c.Rows("select * from providers order by is_default desc,id")
		for _, m := range r {
			Public(m)
		}
		return Items(r)
	})
	a.Writes(path, func(c *C) any {
		id := c.WriteID()
		b := c.B
		if b["is_default"] == true {
			c.Exec("update providers set is_default=0")
		}
		if id > 0 && Str(b["api_key"]) == "" {
			delete(b, "api_key")
		}
		r := c.GetRow("providers", c.Save("providers", id, b, "name base_url model api_key is_default"))
		u, e := url.Parse(Str(r["base_url"]))
		Require(e == nil && In(u.Scheme, "https http") && u.Host != "" && u.User == nil)
		return Public(r)
	})
	a.DeleteRow(path, "providers")
	a.Route("POST", path+"/:id/test", func(c *C) any {
		r := c.GetRow("providers", c.ID())
		c.Finish()
		start := time.Now()
		_, ok := call(c, r, "Reply OK")
		msg := "连接失败"
		if ok {
			msg = "连接成功"
		}
		return M{"ok": ok, "message": msg, "latency_ms": time.Since(start).Milliseconds()}
	})
	a.Route("POST", "/ai/quick-entry", func(c *C) any {
		s := Str(c.B["text"])
		d := Local(c, s)
		source := "local"
		if r := c.Rows("select * from providers order by is_default desc,id limit 1"); len(r) > 0 {
			c.Finish()
			v, ok := call(c, r[0], "今天是"+c.Today()+"，提取账单，只返回 JSON，字段 type(expense/income/transfer), amount_cents(整数分), occurred_on(YYYY-MM-DD), remark。输入："+s)
			if ok && parse(v, d) {
				source = "ai"
			}
		}
		return M{"source": source, "draft": d}
	})
}
