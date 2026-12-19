package inventory

import (
	"strings"
	"time"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"

	"github.com/gin-gonic/gin"
)

func (r *Item) summarize(b []Batch) {
	if b == nil {
		b = []Batch{}
	}
	r.Batches = b
	r.UrgencyStatus = "no_expiry"
	for _, x := range b {
		r.TotalQuantity += x.Quantity
		if r.EarliestExpiry == "" && x.Quantity > 0 && x.ExpiresOn != "" {
			r.EarliestExpiry = x.ExpiresOn
			r.UrgencyStatus = x.Status
		}
	}
}

func list(c *httpx.C) (any, error) {
	tab, q := c.DefaultQuery("tab", "all"), strings.ToLower(c.Query("q"))
	counts := map[string]int{"all": 0, "medicine": 0, "expiring": 0, "expired": 0, "restock": 0}
	rows, e := load(c, 0)
	if e != nil {
		return nil, e
	}
	out := []Item{}
	for _, r := range rows {
		active := r.SnoozedUntil <= c.Stamp()
		match := map[string]bool{"all": true, "medicine": r.IsMedicine, "restock": active && r.NeedsRestock, "expired": active && r.UrgencyStatus == "expired", "expiring": active && r.UrgencyStatus == "expiring_soon"}
		for k, v := range match {
			if v {
				counts[k]++
			}
		}
		if (match[tab] || tab == "expiring" && match["expired"]) && strings.Contains(strings.ToLower(r.Name+r.Barcode+r.Category), q) {
			out = append(out, r)
		}
	}
	return gin.H{"items": out, "counts": counts}, nil
}

func batch(c *httpx.C, id, parent int64, b httpx.Patch) (Batch, error) {
	var zero Batch
	fields := "quantity opened_on expires_on location note"
	for _, k := range []string{"opened_on", "expires_on"} {
		if b[k] != nil {
			var s string
			if b.Decode(k, &s) != nil {
				return zero, errs.Invalid()
			}
			if s != "" {
				if _, e := httpx.Date(s, time.DateOnly); e != nil {
					return zero, e
				}
			}
		}
	}
	if id == 0 {
		if e := b.Set("item_id", parent); e != nil {
			return zero, e
		}
		fields += " item_id unit"
		if b["unit"] == nil {
			var unit string
			if e := c.Q.QueryRow("select unit from inventory_items where id=?", parent).Scan(&unit); e != nil {
				return zero, e
			}
			if e := b.Set("unit", unit); e != nil {
				return zero, e
			}
		}
	}
	id, e := b.Save(c.Q, "batches", id, fields)
	if e != nil {
		return zero, e
	}
	r, e := db.One[Batch](c.Q, "select * from batches where id=?", id)
	if e != nil {
		return zero, e
	}
	e = r.classify(c.Today())
	return r, e
}
