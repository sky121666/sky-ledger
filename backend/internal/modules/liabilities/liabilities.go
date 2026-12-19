package liabilities

import (
	"personal-ledger/internal/modules/accounts"
	. "personal-ledger/internal/platform/httpx"
	"time"
)

func Due(c *C, month string) M {
	return c.One("select count(*) n,coalesce(sum(min(installment_cents,remaining_cents)),0) amount from plans where status='active' and substr(next_due_date,1,7)=? and next_due_date>=?", month, c.Today())
}
func overview(c *C) any {
	m := c.One("select count(*) active_plans_count,coalesce(sum(remaining_cents),0) total_remaining_debt_cents,coalesce(sum(min(installment_cents,remaining_cents)) filter(where substr(next_due_date,1,7)=?),0) monthly_due_cents from plans where status='active'", c.Today()[:7])
	n := accounts.Net(c, true)
	m["receivable_cents"] = n["lending_receivable_cents"]
	m["payable_cents"] = n["lending_payable_cents"]
	return m
}
func detail(c *C, t string, id int64) M {
	if t == "plans" {
		return c.One("select p.*,coalesce(a.name,'') account_name from plans p left join accounts a on p.account_id=a.id where p.id=?", id)
	}
	r := c.GetRow(t, id)
	r["records"] = c.Rows("select * from records where lending_id=? order by occurred_on desc,id desc", id)
	return r
}
func pay(c *C, t string) any {
	id := c.ID()
	r := c.GetRow(t, id)
	b := c.B
	n := Num(b["amount_cents"])
	Require(n > 0 && n <= Num(r["remaining_cents"]))
	left := Num(r["remaining_cents"]) - n
	if t == "plans" {
		from := Num(b["from_account_id"])
		accounts.Post(c, from, -n, "payment", b, nil)
		if v := r["account_id"]; v != nil && accounts.Debt(c.GetRow("accounts", Num(v))) {
			Require(from != Num(v))
			accounts.Post(c, Num(v), n, "payment", b, nil)
		}
		status := "active"
		date := Str(r["next_due_date"])
		if left == 0 {
			status = "paid"
		} else if date != "" {
			next := Date(date[:7], "2006-01").AddDate(0, 1, 0)
			day := min(int(Num(r["due_day"])), next.AddDate(0, 1, -1).Day())
			date = next.AddDate(0, 0, day-1).Format(time.DateOnly)
		}
		c.Exec("update plans set paid_periods=paid_periods+1,remaining_cents=?,status=?,next_due_date=? where id=?", left, status, date, id)
	} else {
		status := "open"
		if left == 0 {
			status = "settled"
		}
		if r["direction"] == "borrowed" {
			n = -n
		}
		accounts.Post(c, Num(b["account_id"]), n, "repayment", b, nil)
		b["lending_id"] = id
		c.Save("records", 0, b, "lending_id amount_cents account_id occurred_on remark")
		c.Exec("update lendings set remaining_cents=?,status=? where id=?", left, status, id)
	}
	return detail(c, t, id)
}
func Register(a API) {
	a.Route("GET", "/liabilities/overview", overview)
	for t, action := range map[string]string{"plans": "pay", "lendings": "repay"} {
		path := "/liabilities/" + t
		a.Route("GET", path, func(c *C) any {
			rows := c.Rows("select id from " + t + " order by id desc")
			for i, r := range rows {
				rows[i] = detail(c, t, Num(r["id"]))
			}
			return Items(rows)
		})
		a.Writes(path, func(c *C) any {
			id := c.WriteID()
			b := c.B
			fields := "direction counterparty principal_cents remaining_cents due_date status note"
			total := "principal_cents"
			date := "due_date"
			if t == "plans" {
				fields = "name account_id total_cents remaining_cents installment_cents total_periods paid_periods due_day next_due_date status note"
				total = "total_cents"
				date = "next_due_date"
			}
			if s := Str(b[date]); s != "" {
				d := Date(s, time.DateOnly)
				if t == "plans" && b["due_day"] == nil {
					b["due_day"] = d.Day()
				}
			}
			if id == 0 && b["remaining_cents"] == nil {
				b["remaining_cents"] = b[total]
			}
			r := detail(c, t, c.Save(t, id, b, fields))
			Require(Num(r[total]) > 0)
			if t == "plans" {
				Require(Num(r["due_day"]) >= 1 && Num(r["due_day"]) <= 31 && Num(r["installment_cents"]) > 0)
			} else {
				Require(In(Str(r["status"]), "open settled"))
			}
			return r
		})
		a.DeleteRow(path, t)
		a.Route("POST", path+"/:id/"+action, func(c *C) any { return pay(c, t) })
	}
}
