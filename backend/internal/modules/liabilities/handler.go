package liabilities

import (
	"sky-ledger/internal/platform/httpx"
)

func Register(a httpx.API) {
	a.Route("GET", "/liabilities/cards/:id", getCard)
	a.Route("PUT", "/liabilities/cards/:id", putCard)
	a.Route("GET", "/liabilities/overview", overview)
	for t, action := range map[string]string{"plans": "pay", "lendings": "repay"} {
		path := "/liabilities/" + t
		a.Route("GET", path, func(c *httpx.C) (any, error) {
			if t == "plans" {
				return httpx.Items(listPlans(c.Q))
			}
			return httpx.Items(lendings(c.Q, 0))
		})
		a.Writes(path, func(c *httpx.C) (any, error) { return save(c, t) })
		a.Route("DELETE", path+"/:id", func(c *httpx.C) (any, error) {
			var uid string
			if e := c.Q.QueryRow("select sync_uid from "+t+" where id=?", c.ID).Scan(&uid); e != nil {
				return nil, e
			}
			out, e := c.Remove(t)
			if e != nil {
				return nil, e
			}
			entityType := "lendings"
			if t == "plans" {
				entityType = "liabilities"
			}
			if e = appendLiabilitySync(c, entityType, c.ID, uid, "delete", nil); e != nil {
				return nil, e
			}
			return out, nil
		})
		a.Route("POST", path+"/:id/"+action, func(c *httpx.C) (any, error) {
			b, e := httpx.Bind[Payment](c)
			if e != nil {
				return nil, e
			}
			if t == "plans" {
				return pay(c, b)
			}
			return repay(c, b)
		})
	}
}
