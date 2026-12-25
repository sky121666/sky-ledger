package inventory

import (
	"database/sql"
	"time"

	"sky-ledger/internal/modules/notifications"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

func batchItemState(c *httpx.C, batchID int64) (int64, string, float64) {
	var itemID int64
	var name string
	var total float64
	err := c.Q.QueryRow(`select b.item_id, i.name, coalesce((select sum(quantity) from batches where item_id=b.item_id),0)
		from batches b join inventory_items i on i.id=b.item_id where b.id=?`, batchID).Scan(&itemID, &name, &total)
	if err == sql.ErrNoRows || err != nil {
		return 0, "", 0
	}
	return itemID, name, total
}

func markRestockIfDepleted(c *httpx.C, itemID int64, itemName string, prevTotal float64) error {
	if itemID <= 0 || prevTotal <= 0 {
		return nil
	}
	var newTotal float64
	if err := c.Q.QueryRow("select coalesce(sum(quantity),0) from batches where item_id=?", itemID).Scan(&newTotal); err != nil {
		return err
	}
	if newTotal == 0 {
		if _, err := c.Q.Exec("update inventory_items set needs_restock=1,snoozed_until='' where id=?", itemID); err != nil {
			return err
		}
		if uid, err := db.EnsureSyncUID(c.Q, "inventory_items", itemID); err == nil {
			if it, err := item(c, itemID); err == nil {
				if err := appendInventorySync(c, itemID, uid, "upsert", &it); err != nil {
					return err
				}
			}
		}
		return notifications.QueueStockZero(c, itemID, itemName)
	}
	return nil
}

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
		uid, e := db.EnsureSyncUID(c.Q, "inventory_items", id)
		if e != nil {
			return nil, e
		}
		it, e := item(c, id)
		if e != nil {
			return nil, e
		}
		it.SyncUID = uid
		if e = appendInventorySync(c, id, uid, "upsert", &it); e != nil {
			return nil, e
		}
		return it, nil
	})
	a.Route("DELETE", path+"/:id", func(c *httpx.C) (any, error) {
		var uid string
		if e := c.Q.QueryRow("select sync_uid from inventory_items where id=?", c.ID).Scan(&uid); e != nil {
			return nil, e
		}
		out, e := c.Remove("inventory_items")
		if e != nil {
			return nil, e
		}
		if e = appendInventorySync(c, c.ID, uid, "delete", nil); e != nil {
			return nil, e
		}
		return out, nil
	})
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
		uid, e := db.EnsureSyncUID(c.Q, "inventory_items", c.ID)
		if e != nil {
			return nil, e
		}
		it, e := item(c, c.ID)
		if e != nil {
			return nil, e
		}
		if e = appendInventorySync(c, c.ID, uid, "upsert", &it); e != nil {
			return nil, e
		}
		return it, nil
	})
	a.Route("PATCH", "/inventory/batches/:id", func(c *httpx.C) (any, error) {
		p, e := httpx.Bind[httpx.Patch](c)
		if e != nil {
			return nil, e
		}
		itemID, itemName, prevTotal := batchItemState(c, c.ID)
		res, e := batch(c, c.ID, 0, p)
		if e != nil {
			return nil, e
		}
		if e = markRestockIfDepleted(c, itemID, itemName, prevTotal); e != nil {
			return nil, e
		}
		return res, nil
	})
	a.Route("DELETE", "/inventory/batches/:id", func(c *httpx.C) (any, error) {
		itemID, itemName, prevTotal := batchItemState(c, c.ID)
		out, e := c.Remove("batches")
		if e != nil {
			return nil, e
		}
		if e = markRestockIfDepleted(c, itemID, itemName, prevTotal); e != nil {
			return nil, e
		}
		return out, nil
	})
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
		uid, e := db.EnsureSyncUID(c.Q, "inventory_items", c.ID)
		if e != nil {
			return nil, e
		}
		it, e := item(c, c.ID)
		if e != nil {
			return nil, e
		}
		if e = appendInventorySync(c, c.ID, uid, "upsert", &it); e != nil {
			return nil, e
		}
		return it, nil
	})
}
