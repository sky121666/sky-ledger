package accounts

import (
	"math"
	. "personal-ledger/internal/platform/httpx"
	"personal-ledger/internal/platform/money"
	"time"
)

func Debt(m M) bool { return In(Str(m["type"]), "loan credit") }
func Post(c *C, id, amount int64, kind string, b M, tx any) {
	a := c.GetRow("accounts", id)
	if Debt(a) && kind != "adjustment" {
		Require(amount != math.MinInt64)
		amount = -amount
	}
	if Debt(a) && tx == nil {
		Require(money.Add(Num(a["balance_cents"]), amount) >= 0)
	}
	Date(Str(b["occurred_on"]), time.DateOnly)
	c.Exec("update accounts set balance_cents=balance_cents+? where id=?", amount, id)
	c.Exec("insert into account_logs(account_id,transaction_id,type,delta_cents,occurred_on,remark,category_name,category_icon,created_at) values(?,?,?,?,?,?,?,?,?)", id, tx, kind, amount, b["occurred_on"], Str(b["remark"]), Str(b["category_name"]), Str(b["category_icon"]), c.Stamp())
}
func List(c *C, all bool) []M {
	return c.Rows("select * from accounts where is_archived=0 or ? order by sort_order,id", all)
}
func Net(c *C, full bool) M {
	rows := c.Rows("select type,sum(balance_cents) balance_cents from accounts where is_archived=0 group by type")
	var assets, debt int64
	for _, r := range rows {
		r["is_liability"] = Debt(r)
		if Debt(r) {
			debt = money.Add(debt, Num(r["balance_cents"]))
		} else {
			assets = money.Add(assets, Num(r["balance_cents"]))
		}
	}
	n := M{"total_assets_cents": assets, "total_liabilities_cents": debt, "net_assets_cents": money.Add(assets, -debt)}
	if full {
		n["by_type"] = rows
		for k, v := range map[string]string{"receivable": "lent", "payable": "borrowed"} {
			n["lending_"+k+"_cents"] = c.One("select coalesce(sum(remaining_cents),0) n from lendings where direction=? and status='open'", v)["n"]
		}
	}
	return n
}
func logs(c *C) any {
	m, size, offset := c.Page(20)
	s := c.Query("account_id")
	m["total"] = c.One("select count(*) n from account_logs where ?='' or account_id=?", s, s)["n"]
	m["items"] = c.Rows(`select l.*,a.name account_name,a.initial_balance_cents+sum(l.delta_cents) over(partition by l.account_id order by l.occurred_on,l.id) balance_after_cents from account_logs l join accounts a on a.id=l.account_id where ?='' or l.account_id=? order by l.occurred_on desc,l.id desc limit ? offset ?`, s, s, size, offset)
	return m
}
func Register(a API) {
	a.Route("GET", "/accounts/logs", logs)
	a.Route("GET", "/net-worth", func(c *C) any { return Net(c, true) })
	a.Route("GET", "/accounts", func(c *C) any {
		return M{"items": List(c, c.Query("include_archived") == "true"), "net_worth": Net(c, false)}
	})
	a.Writes("/accounts", func(c *C) any {
		id := c.WriteID()
		b := c.B
		fields := "name type icon credit_limit_cents note"
		if id == 0 {
			Require(Str(b["name"]) != "")
			fields += " initial_balance_cents balance_cents"
			b["balance_cents"] = int64(0)
			if v := b["initial_balance_cents"]; v != nil {
				b["balance_cents"] = v
			}
		} else {
			fields += " is_archived sort_order"
			if b["type"] != nil && Debt(c.GetRow("accounts", id)) != Debt(b) && len(c.Rows("select 1 from account_logs where account_id=? limit 1", id)) > 0 {
				Fail(409, "已有流水，无法改变资产负债方向")
			}
		}
		r := c.GetRow("accounts", c.Save("accounts", id, b, fields))
		Require(!Debt(r) || Num(r["balance_cents"]) >= 0)
		return r
	})
	a.DeleteRow("/accounts", "accounts")
	a.Route("POST", "/accounts/:id/adjust", func(c *C) any {
		id := c.ID()
		v := Num(c.GetRow("accounts", id)["balance_cents"])
		target := Num(c.B["target_balance_cents"])
		d := target - v
		Require((target >= v) == (d >= 0))
		Post(c, id, d, "adjustment", c.B, nil)
		return c.GetRow("accounts", id)
	})
}
