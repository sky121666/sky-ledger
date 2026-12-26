package ai

import (
	"time"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/httpx"

	"github.com/gin-gonic/gin"
)

func Register(a httpx.API) {
	const path = "/ai/providers"
	a.Route("GET", path, func(c *httpx.C) (any, error) {
		r, e := db.Select[Provider](c.Q, providers)
		if e != nil {
			return nil, e
		}
		for i := range r {
			if err := decryptProvider(c.Q, &r[i]); err != nil {
				return nil, err
			}
			r[i].redact()
		}
		return httpx.Items(r, nil)
	})
	a.Writes(path, save)
	a.DeleteRow(path, "providers")
	a.ReadOnly().Route("POST", path+"/discover", discoverModels)
	a.ReadOnly().Route("POST", path+"/:id/test", func(c *httpx.C) (any, error) {
		r, e := get(c.Q, c.ID)
		if e != nil {
			return nil, e
		}
		start := time.Now()
		_, errMsg, ok := callWithTimeout(c, r, quick{}, "Reply OK", probeTimeout)
		msg := "连接成功"
		if !ok {
			if errMsg != "" {
				msg = errMsg
			} else {
				msg = "连接失败"
			}
		}
		return gin.H{"ok": ok, "message": msg, "latency_ms": time.Since(start).Milliseconds()}, nil
	})
	a.WithLimit(8<<20).ReadOnly().Route("POST", "/ai/quick-entry", func(c *httpx.C) (any, error) {
		b, e := httpx.Bind[quick](c)
		if e != nil {
			return nil, e
		}
		source, d, drafts, diag, e := parseQuickAll(c, b, nil)
		if e != nil {
			return nil, e
		}
		out := gin.H{"source": source, "draft": d}
		if len(drafts) >= 2 {
			out["drafts"] = drafts
		}
		if diag != "" {
			out["message"] = diag
		}
		return out, nil
	})
	a.ReadOnly().Route("POST", "/ai/classify-categories", classifyCategories)
	a.ReadOnly().Route("POST", "/ai/analyze-rules", analyzeRules)
	a.ReadOnly().Route("POST", "/ai/report-summary", reportSummary)
	a.ReadOnly().Route("POST", "/ai/theme", generateTheme)
	a.ReadOnly().Route("POST", "/ai/budget-plan", suggestBudgetPlan)
	a.WithLimit(8<<20).ReadOnly().Route("POST", "/ai/inventory-item", recognizeInventoryItem)
	a.WithLimit(8<<20).ReadOnly().Route("POST", "/ai/shopping", recognizeShopping)
	registerInsightIntent(a)
}
