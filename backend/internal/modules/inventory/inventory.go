package inventory

import (
	. "personal-ledger/internal/platform/httpx"
	"strings"
	"time"
)

func Batch(c *C, r M) {
	s := Str(r["expires_on"])
	r["status"] = "no_expiry"
	r["days_until_expiry"] = nil
	if s == "" {
		return
	}
	days := int(Date(s, time.DateOnly).Sub(Date(c.Today(), time.DateOnly)) / (24 * time.Hour))
	r["days_until_expiry"] = days
	switch {
	case days < 0:
		r["status"] = "expired"
	case days <= 7:
		r["status"] = "expiring_soon"
	default:
		r["status"] = "future"
	}
}
func item(c *C, r M) M {
	b := c.Rows("select * from batches where item_id=? order by expires_on,id", r["id"])
	r["batches"] = b
	var total float64
	first := ""
	r["urgency_status"] = "no_expiry"
	for _, x := range b {
		Batch(c, x)
		q := x["quantity"].(float64)
		total += q
		if first == "" && q > 0 && Str(x["expires_on"]) != "" {
			first = Str(x["expires_on"])
			r["urgency_status"] = x["status"]
		}
	}
	r["total_quantity"] = total
	r["earliest_expiry"] = first
	return r
}
func List(c *C, tab, q string) M {
	counts := map[string]int{"all": 0, "medicine": 0, "expiring": 0, "expired": 0, "restock": 0}
	out := []M{}
	for _, r := range c.Rows("select * from inventory_items order by id desc") {
		item(c, r)
		active := Str(r["snoozed_until"]) <= c.Stamp()
		match := map[string]bool{"all": true, "medicine": r["is_medicine"] == true, "restock": active && r["needs_restock"] == true, "expired": active && r["urgency_status"] == "expired", "expiring": active && r["urgency_status"] == "expiring_soon"}
		for k, v := range match {
			if v {
				counts[k]++
			}
		}
		if (match[tab] || tab == "expiring" && match["expired"]) && strings.Contains(strings.ToLower(Str(r["name"])+Str(r["barcode"])+Str(r["category"])), strings.ToLower(q)) {
			out = append(out, r)
		}
	}
	return M{"items": out, "counts": counts}
}
func batch(c *C, id, parent int64, b M) M {
	fields := "quantity opened_on expires_on location note"
	for _, k := range []string{"opened_on", "expires_on"} {
		if s := Str(b[k]); s != "" {
			Date(s, time.DateOnly)
		}
	}
	if id == 0 {
		b["item_id"] = parent
		fields += " item_id unit"
		if b["unit"] == nil {
			b["unit"] = c.GetRow("inventory_items", parent)["unit"]
		}
	}
	r := c.GetRow("batches", c.Save("batches", id, b, fields))
	Batch(c, r)
	return r
}
func Register(a API) {
	const path = "/inventory/items"
	a.Route("GET", "/inventory", func(c *C) any { return List(c, c.DefaultQuery("tab", "all"), c.Query("q")) })
	a.Writes(path, func(c *C) any {
		id := c.WriteID()
		if id == 0 {
			Require(Str(c.B["name"]) != "")
		}
		id = c.Save("inventory_items", id, c.B, "name category is_medicine barcode unit needs_restock note")
		if b, ok := c.B["initial_batch"].(M); ok && c.Request.Method == "POST" {
			batch(c, 0, id, b)
		}
		return item(c, c.GetRow("inventory_items", id))
	})
	a.DeleteRow(path, "inventory_items")
	a.Route("POST", path+"/:id/restock", func(c *C) any {
		id := c.ID()
		r := batch(c, 0, id, c.B)
		Require(r["quantity"].(float64) > 0)
		c.Exec("update inventory_items set needs_restock=0,snoozed_until='' where id=?", id)
		return item(c, c.GetRow("inventory_items", id))
	})
	a.Route("PATCH", "/inventory/batches/:id", func(c *C) any { return batch(c, c.ID(), 0, c.B) })
	a.DeleteRow("/inventory/batches", "batches")
	a.Route("POST", path+"/:id/snooze", func(c *C) any {
		h := Num(c.B["hours"])
		Require(h > 0 && h <= 87600)
		c.Exec("update inventory_items set snoozed_until=? where id=?", c.Now.Add(time.Duration(h)*time.Hour).UTC().Format(time.RFC3339), c.ID())
		return item(c, c.GetRow("inventory_items", c.ID()))
	})
}
