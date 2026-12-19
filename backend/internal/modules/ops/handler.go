package ops

import (
	"sky-ledger/internal/platform/httpx"

	"github.com/gin-gonic/gin"
)

func export(c *httpx.C) (any, error) {
	b := backup{format, 1, c.Stamp(), dataSet{}}
	for _, t := range tables {
		rows, e := dump(c.Q, t)
		if e != nil {
			return nil, e
		}
		b.Data[t] = rows
	}
	c.Header("Content-Disposition", "attachment; filename=sky-ledger.json")
	return b, nil
}

func restore(c *httpx.C) (any, error) {
	b, e := httpx.Bind[backup](c)
	if e != nil {
		return nil, e
	}
	counts, e := replace(c.Q, b)
	return gin.H{"counts": counts}, e
}

func seedDemo(c *httpx.C) (any, error) {
	n, e := seedDemoData(c)
	return gin.H{"ok": true, "months": 12, "transactions": n}, e
}

func clearData(c *httpx.C) (any, error) {
	if e := clearBusiness(c.Q); e != nil {
		return nil, e
	}
	return httpx.OK()
}

func Register(a httpx.API) {
	a.Route("GET", "/backup/export", export)
	a.WithLimit(128<<20).Route("POST", "/backup/restore", restore)
	a.Route("POST", "/backup/seed-demo", seedDemo)
	a.Route("POST", "/backup/clear-data", clearData)
}
