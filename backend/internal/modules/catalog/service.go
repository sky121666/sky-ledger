package catalog

import (
	"strings"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

func save(c *httpx.C, t string) (any, error) {
	b, e := httpx.Bind[httpx.Patch](c)
	if e != nil {
		return nil, e
	}
	fields := "name"
	if t == "categories" {
		fields += " icon sort_order"
		if c.ID == 0 {
			var typ string
			if b.Decode("type", &typ) != nil || !httpx.In(typ, "income expense") {
				return nil, errs.Invalid()
			}
			fields += " type"
		}
	}
	if c.ID == 0 || b["name"] != nil {
		var name string
		if b.Decode("name", &name) != nil || strings.TrimSpace(name) == "" {
			return nil, errs.Invalid()
		}
	}
	id, e := b.Save(c.Q, t, c.ID, fields)
	if e != nil {
		return nil, e
	}
	if t == "tags" {
		return db.One[Tag](c.Q, "select * from tags where id=?", id)
	}
	return db.One[Category](c.Q, "select * from categories where id=?", id)
}
