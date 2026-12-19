package ledger

import (
	"encoding/json"
	"maps"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"

	"github.com/gin-gonic/gin"
)

func Register(a httpx.API) {
	a.Route("GET", "/transactions", list)
	a.Writes("/transactions", save)
	a.Route("DELETE", "/transactions/:id", func(c *httpx.C) (any, error) {
		if e := erase(c, []int64{c.ID}); e != nil {
			return nil, e
		}
		return httpx.OK()
	})
	a.Route("POST", "/transactions/batch-delete", func(c *httpx.C) (any, error) {
		b, e := httpx.Bind[batch](c)
		if e != nil {
			return nil, e
		}
		if b.IDs == nil {
			return nil, errs.Invalid()
		}
		return gin.H{"deleted": len(b.IDs)}, erase(c, b.IDs)
	})
	a.Route("GET", "/transactions/export/csv", exportCSV)
	a.WithLimit(16<<20).Route("POST", "/transactions/import/csv", importCSV)
	for table, action := range map[string]string{"templates": "apply", "recurring": "execute"} {
		path := "/" + table
		a.Route("GET", path, func(c *httpx.C) (any, error) {
			rows, e := db.Select[stored](c.Q, "select * from "+table+" order by id")
			if e != nil {
				return nil, e
			}
			out := make([]httpx.Patch, len(rows))
			for i, r := range rows {
				if json.Unmarshal([]byte(r.Body), &out[i]) != nil || out[i] == nil {
					return nil, errs.Invalid()
				}
				if e = out[i].Set("id", r.ID); e != nil {
					return nil, e
				}
			}
			return httpx.Items(out, nil)
		})
		a.Writes(path, func(c *httpx.C) (any, error) {
			b, e := httpx.Bind[httpx.Patch](c)
			if e != nil {
				return nil, e
			}
			if _, e = inputFrom(b); e != nil {
				return nil, e
			}
			raw, e := json.Marshal(b)
			if e != nil {
				return nil, e
			}
			p := httpx.Patch{}
			if e = p.Set("body", string(raw)); e != nil {
				return nil, e
			}
			id, e := p.Save(c.Q, table, c.ID, "body")
			if e != nil {
				return nil, e
			}
			e = b.Set("id", id)
			return b, e
		})
		a.Route("POST", path+"/:id/"+action, func(c *httpx.C) (any, error) {
			r, e := db.One[stored](c.Q, "select * from "+table+" where id=?", c.ID)
			if e != nil {
				return nil, e
			}
			var b httpx.Patch
			if json.Unmarshal([]byte(r.Body), &b) != nil || b == nil {
				return nil, errs.Invalid()
			}
			if e = b.Set("occurred_on", c.Today()); e != nil {
				return nil, e
			}
			if c.Request.ContentLength != 0 {
				p, e := httpx.Bind[httpx.Patch](c)
				if e != nil {
					return nil, e
				}
				maps.Copy(b, p)
			}
			v, e := inputFrom(b)
			if e != nil {
				return nil, e
			}
			return write(c, 0, v)
		})
		a.DeleteRow(path, table)
	}
}
