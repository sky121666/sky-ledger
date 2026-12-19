package catalog

import (
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

func Register(a httpx.API) {
	for _, t := range []string{"categories", "tags"} {
		a.Route("GET", "/"+t, func(c *httpx.C) (any, error) {
			if t == "tags" {
				return httpx.Items(db.Select[Tag](c.Q, "select * from tags order by id"))
			}
			s := c.Query("type")
			if s != "" && !httpx.In(s, "income expense") {
				return nil, errs.Invalid()
			}
			return httpx.Items(db.Select[Category](c.Q, "select * from categories where ?='' or type=? order by sort_order,id", s, s))
		})
		a.Writes("/"+t, func(c *httpx.C) (any, error) { return save(c, t) })
		a.Route("DELETE", "/"+t+"/:id", func(c *httpx.C) (any, error) {
			if t == "tags" {
				used, e := linked(c.Q, c.ID)
				if e != nil {
					return nil, e
				}
				if used {
					return nil, errs.Conflict("标签已关联交易")
				}
			}
			return c.Remove(t)
		})
	}
}
