package ops

import (
	"personal-ledger/internal/modules/identity"
	. "personal-ledger/internal/platform/httpx"
	"strings"
	"time"
)

var tables = strings.Fields("preferences accounts categories tags transactions requests account_logs templates recurring budgets plans lendings records inventory_items batches providers")

const format = "personal-ledger-v2"

func export(c *C) any {
	data := M{}
	for _, t := range tables {
		r := c.Rows("select * from " + t + " order by id")
		if t == "providers" {
			for _, m := range r {
				delete(m, "api_key")
			}
		}
		data[t] = r
	}
	c.Header("Content-Disposition", "attachment; filename=ledger.json")
	return M{"format": format, "schema_version": 1, "exported_at": c.Stamp(), "data": data}
}
func restore(c *C) any {
	Require(c.B["format"] == format && Num(c.B["schema_version"]) == 1)
	data, ok := c.B["data"].(M)
	Require(ok && len(data) == len(tables))
	keys := map[int64]M{}
	for _, r := range c.Rows("select * from providers") {
		keys[Num(r["id"])] = r
	}
	for i := len(tables) - 1; i >= 0; i-- {
		c.Exec("delete from " + tables[i])
	}
	counts := M{}
	for _, t := range tables {
		rows, ok := data[t].([]any)
		Require(ok)
		counts[t] = len(rows)
		fields := []string{}
		for _, col := range c.Rows("pragma table_info(" + t + ")") {
			if col["name"] != "api_key" {
				fields = append(fields, Str(col["name"]))
			}
		}
		for _, x := range rows {
			r, ok := x.(M)
			Require(ok && len(r) == len(fields))
			for _, k := range fields {
				_, ok := r[k]
				Require(ok)
			}
			id := Num(r["id"])
			Require(id > 0)
			for _, k := range []string{"occurred_on", "opened_on", "expires_on", "next_due_date", "due_date"} {
				if s := Str(r[k]); s != "" {
					Date(s, time.DateOnly)
				}
			}
			switch t {
			case "preferences":
				identity.Validate(Decode(Str(r["body"])))
			case "transactions", "account_logs", "records":
				Date(Str(r["occurred_on"]), time.DateOnly)
			case "budgets":
				Date(Str(r["month"]), "2006-01")
			case "templates", "recurring":
				Decode(Str(r["body"]))
			case "requests":
				Decode(Str(r["response"]))
			}
			c.Save(t, 0, r, strings.Join(fields, " "))
			if t == "providers" && keys[id] != nil && keys[id]["base_url"] == r["base_url"] {
				c.Exec("update providers set api_key=? where id=?", keys[id]["api_key"], id)
			}
		}
	}
	Require(counts["preferences"] == 1)
	Require(len(c.Rows(`select id from accounts a where (type in ('credit','loan') and balance_cents<0) or balance_cents!=initial_balance_cents+coalesce((select sum(delta_cents) from account_logs where account_id=a.id),0)`)) == 0)
	Require(len(c.Rows("select t.id from transactions t join categories k on k.id=t.category_id where t.type<>k.type")) == 0)
	return M{"counts": counts}
}
func Register(a API) {
	a.Route("GET", "/backup/export", export)
	a.Route("POST", "/backup/restore", restore)
}
