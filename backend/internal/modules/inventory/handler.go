package inventory

import (
	"time"

	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

func Register(a httpx.API) {
	const path = "/inventory/items"
	a.Route("GET", "/inventory", list)
	a.Writes(path, func(c *httpx.C) (any, error) {
		b, e := httpx.Bind[httpx.Patch](c)
		if e != nil {
			return nil, e
		}
		if c.ID == 0 || b["name"] != nil {
			var name string
			if b.Decode("name", &name) != nil || name == "" {
				return nil, errs.Invalid()
			}
		}
		id, e := b.Save(c.Q, "inventory_items", c.ID, "name category is_medicine barcode unit needs_restock note")
		if e != nil {
			return nil, e
		}
		if c.ID == 0 && b["initial_batch"] != nil {
			var p httpx.Patch
			if b.Decode("initial_batch", &p) != nil || p == nil {
				return nil, errs.Invalid()
			}
			if _, e = batch(c, 0, id, p); e != nil {
				return nil, e
			}
		}
		return item(c, id)
	})
	a.DeleteRow(path, "inventory_items")
	a.Route("GET", path+"/:id/image", serveImage)
	a.WithLimit(512<<10).Route("PUT", path+"/:id/image", putImage)
	a.Route("DELETE", path+"/:id/image", deleteImage)
	a.Route("POST", path+"/:id/restock", func(c *httpx.C) (any, error) {
		b, e := httpx.Bind[httpx.Patch](c)
		if e != nil {
			return nil, e
		}
		r, e := batch(c, 0, c.ID, b)
		if e != nil {
			return nil, e
		}
		if r.Quantity <= 0 {
			return nil, errs.Invalid()
		}
		if _, e = c.Q.Exec("update inventory_items set needs_restock=0,snoozed_until='' where id=?", c.ID); e != nil {
			return nil, e
		}
		return item(c, c.ID)
	})
	a.Route("PATCH", "/inventory/batches/:id", func(c *httpx.C) (any, error) {
		p, e := httpx.Bind[httpx.Patch](c)
		if e != nil {
			return nil, e
		}
		return batch(c, c.ID, 0, p)
	})
	a.DeleteRow("/inventory/batches", "batches")
	a.Route("POST", path+"/:id/snooze", func(c *httpx.C) (any, error) {
		b, e := httpx.Bind[snooze](c)
		if e != nil {
			return nil, e
		}
		if b.Hours != 24 {
			return nil, errs.Invalid()
		}
		if _, e = c.Q.Exec("update inventory_items set snoozed_until=? where id=?", c.Now.Add(24*time.Hour).UTC().Format(time.RFC3339), c.ID); e != nil {
			return nil, e
		}
		return item(c, c.ID)
	})
}
