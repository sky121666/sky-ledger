package liabilities

import (
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/httpx"
)

func Register(a httpx.API) {
	a.Route("GET", "/liabilities/overview", overview)
	for t, action := range map[string]string{"plans": "pay", "lendings": "repay"} {
		path := "/liabilities/" + t
		a.Route("GET", path, func(c *httpx.C) (any, error) {
			if t == "plans" {
				return httpx.Items(db.Select[Plan](c.Q, plans+"order by p.id desc"))
			}
			return httpx.Items(lendings(c.Q, 0))
		})
		a.Writes(path, func(c *httpx.C) (any, error) { return save(c, t) })
		a.DeleteRow(path, t)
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
