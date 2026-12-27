package catalog

import (
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

func Register(a httpx.API) {
	a.Route("POST", "/categories/seed-defaults", func(c *httpx.C) (any, error) {
		addedCats, addedTags, err := seedMissingDefaults(c.Q)
		if err != nil {
			return nil, err
		}
		return map[string]int{
			"added_categories": addedCats,
			"added_tags":       addedTags,
		}, nil
	})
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
			var uid string
			if e := c.Q.QueryRow("select sync_uid from "+t+" where id=?", c.ID).Scan(&uid); e != nil {
				return nil, e
			}
			out, e := c.Remove(t)
			if e != nil {
				return nil, e
			}
			if e := appendCatalogSync(c, t, c.ID, uid, "delete", nil); e != nil {
				return nil, e
			}
			return out, nil
		})
	}
}
