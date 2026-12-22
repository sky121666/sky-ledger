package accounts

import (
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/httpx"

	"github.com/gin-gonic/gin"
)

func Register(a httpx.API) {
	registerAssetReads(a)
	a.Route("GET", "/accounts/logs", logs)
	a.Route("GET", "/net-worth", func(c *httpx.C) (any, error) { return Net(c.Q, true) })
	a.Route("GET", "/accounts", func(c *httpx.C) (any, error) {
		rows, e := db.Select[Account](c.Q, "select * from accounts where is_archived=0 or ?=1 order by sort_order,id", c.Query("include_archived") == "true")
		if e != nil {
			return nil, e
		}
		n, e := Net(c.Q, true)
		return gin.H{"items": rows, "net_worth": n.Worth}, e
	})
	a.Writes("/accounts", save)
	a.Route("DELETE", "/accounts/:id", func(c *httpx.C) (any, error) {
		if e := protect(c); e != nil {
			return nil, e
		}
		if e := retireAccountReceipt(c.Q, c.ID); e != nil {
			return nil, e
		}
		return c.Remove("accounts")
	})
	a.Route("POST", "/accounts/:id/adjust", adjust)
}
