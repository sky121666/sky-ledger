package ledger

import (
	"encoding/json"
	"personal-ledger/internal/modules/accounts"
	. "personal-ledger/internal/platform/httpx"
	"time"
)

const Select = `select t.*,a.name account_name,coalesce(b.name,'') to_account_name,coalesce(k.name,'') category_name,coalesce(k.icon,'') category_icon from transactions t join accounts a on a.id=t.account_id left join accounts b on b.id=t.to_account_id left join categories k on k.id=t.category_id `
const Order = " order by t.occurred_on desc,t.id desc "

func hydrate(m M) M {
	var tags []string
	Check(json.Unmarshal([]byte(Str(m["tags"])), &tags))
	m["tags"] = tags
	return m
}
func effect(c *C, m M, reverse bool) {
	kind := Str(m["type"])
	amount := Num(m["amount_cents"])
	if kind != "income" {
		amount = -amount
	}
	if reverse {
		amount = -amount
		kind = "reversal"
	}
	accounts.Post(c, Num(m["account_id"]), amount, kind, m, m["id"])
	if m["to_account_id"] != nil {
		accounts.Post(c, Num(m["to_account_id"]), -amount, kind, m, m["id"])
	}
}

// Reversing a settled purchase can temporarily put a credit account below
// zero. Check the final state only, while rollback is still possible.
func validateDebt(c *C) {
	Require(len(c.Rows("select 1 from accounts where type in ('credit','loan') and balance_cents<0 limit 1")) == 0)
}
func Write(c *C, id int64, b M) M {
	Require(Num(b["amount_cents"]) > 0 && Num(b["account_id"]) > 0)
	Date(Str(b["occurred_on"]), time.DateOnly)
	typ := Str(b["type"])
	Require(In(typ, "transfer expense income"))
	if typ == "transfer" {
		Require(Num(b["to_account_id"]) != Num(b["account_id"]))
		b["category_id"] = nil
	} else {
		b["to_account_id"] = nil
		if v := b["category_id"]; v != nil {
			Require(c.GetRow("categories", Num(v))["type"] == typ)
		} else {
			b["category_id"] = nil
		}
	}
	tags := []string{}
	if b["tags"] != nil {
		Require(json.Unmarshal([]byte(JSON(b["tags"])), &tags) == nil)
	}
	b["tags"] = JSON(tags)
	b["remark"] = Str(b["remark"])
	b["updated_at"] = c.Stamp()
	fields := "type amount_cents account_id to_account_id category_id tags occurred_on remark updated_at"
	if id > 0 {
		effect(c, c.One(Select+"where t.id=?", id), true)
	} else {
		fields += " created_at"
		b["created_at"] = c.Stamp()
	}
	id = c.Save("transactions", id, b, fields)
	r := hydrate(c.One(Select+"where t.id=?", id))
	effect(c, r, false)
	validateDebt(c)
	return r
}
func erase(c *C, id int64) {
	effect(c, c.One(Select+"where t.id=?", id), true)
	c.Exec("delete from transactions where id=?", id)
}
func Register(a API) {
	a.Route("GET", "/transactions", list)
	a.Writes("/transactions", func(c *C) any {
		id := c.WriteID()
		key := c.GetHeader("Idempotency-Key")
		if id != 0 || key == "" {
			return Write(c, id, c.B)
		}
		if r := c.Rows("select response from requests where key=?", key); len(r) > 0 {
			return Decode(Str(r[0]["response"]))
		}
		m := Write(c, 0, c.B)
		c.Exec("insert into requests(key,response) values(?,?)", key, JSON(m))
		return m
	})
	a.Route("DELETE", "/transactions/:id", func(c *C) any { erase(c, c.ID()); validateDebt(c); return OK() })
	a.Route("POST", "/transactions/batch-delete", func(c *C) any {
		ids, ok := c.B["ids"].([]any)
		Require(ok)
		for _, id := range ids {
			erase(c, Num(id))
		}
		validateDebt(c)
		return M{"deleted": len(ids)}
	})
	extras(a)
}
