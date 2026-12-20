package inventory

import (
	"time"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

func load(c *httpx.C, id int64) ([]Item, error) {
	where, batches := "", ""
	var args []any
	if id != 0 {
		where = " where i.id=?"
		batches = " where item_id=?"
		args = append(args, id)
	}
	rows, e := db.Select[Item](c.Q, "select i.*,case when img.sha256 is not null and img.sha256<>'' then '/api/v1/inventory/items/'||i.id||'/image?v='||substr(img.sha256,1,12) else '' end as image_url from inventory_items i left join inventory_images img on img.item_id=i.id"+where+" order by i.id desc", args...)
	if e != nil {
		return nil, e
	}
	all, e := db.Select[Batch](c.Q, "select * from batches"+batches+" order by item_id,expires_on,id", args...)
	if e != nil {
		return nil, e
	}
	byItem := map[int64][]Batch{}
	for _, b := range all {
		if e = b.classify(c.Today()); e != nil {
			return nil, e
		}
		byItem[b.ItemID] = append(byItem[b.ItemID], b)
	}
	for i, r := range rows {
		rows[i].summarize(byItem[r.ID])
	}
	return rows, nil
}

func item(c *httpx.C, id int64) (Item, error) {
	rows, e := load(c, id)
	if e != nil {
		return Item{}, e
	}
	if len(rows) == 0 {
		return Item{}, errs.NotFound("物品不存在")
	}
	return rows[0], nil
}

func Counts(c *httpx.C) (Alerts, error) {
	return db.One[Alerts](c.Q, `with earliest as (
 select item_id,min(expires_on) expiry from batches where quantity>0 and expires_on<>'' group by item_id)
 select count(*) filter(where expiry between ? and ?) expiring_soon_count,
 count(*) filter(where expiry<?) expired_count,
 (select count(*) from inventory_items where needs_restock=1 and snoozed_until<=?) restock_count
 from earliest join inventory_items i on i.id=item_id where i.snoozed_until<=?`, c.Today(), c.Now.AddDate(0, 0, 7).Format(time.DateOnly), c.Today(), c.Stamp(), c.Stamp())
}
