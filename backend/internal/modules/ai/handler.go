package ai

import (
	"time"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/httpx"

	"github.com/gin-gonic/gin"
)

func Register(a httpx.API) {
	a = a.WithLimit(16 << 20)
	const path = "/ai/providers"
	a.Route("GET", path, func(c *httpx.C) (any, error) {
		r, e := db.Select[Provider](c.Q, providers)
		if e != nil {
			return nil, e
		}
		for i := range r {
			r[i].redact()
		}
		return httpx.Items(r, nil)
	})
	a.Writes(path, save)
	a.DeleteRow(path, "providers")
	a.ReadOnly().Route("POST", path+"/:id/test", func(c *httpx.C) (any, error) {
		r, e := get(c.Q, c.ID)
		if e != nil {
			return nil, e
		}
		start := time.Now()
		_, ok := call(c, r, quick{}, "Reply OK")
		msg := "连接失败"
		if ok {
			msg = "连接成功"
		}
		return gin.H{"ok": ok, "message": msg, "latency_ms": time.Since(start).Milliseconds()}, nil
	})
	a.ReadOnly().Route("POST", "/ai/quick-entry", func(c *httpx.C) (any, error) {
		b, e := httpx.Bind[quick](c)
		if e != nil {
			return nil, e
		}
		d, e := Local(c, b.Text)
		if e != nil {
			return nil, e
		}
		source := "local"
		rows, e := db.Select[Provider](c.Q, providers+" limit 1")
		if e != nil {
			return nil, e
		}
		if len(rows) > 0 {
			v, ok := call(c, rows[0], b, "今天是"+c.Today()+"，提取账单，只返回 JSON，字段 type(expense/income/transfer), amount_cents(整数分), occurred_on(YYYY-MM-DD), remark。输入："+b.Text)
			if ok && parse(v, &d) {
				source = "ai"
			}
		}
		return gin.H{"source": source, "draft": d}, nil
	})
}
