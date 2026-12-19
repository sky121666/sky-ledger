package analytics

import (
	. "personal-ledger/internal/platform/httpx"
	"personal-ledger/internal/platform/money"
	"time"
)

func Totals(c *C, v string) M {
	return c.One("select count(*) tx_count,coalesce(sum(amount_cents) filter(where type='income'),0) income_cents,coalesce(sum(amount_cents) filter(where type='expense'),0) expense_cents from transactions where substr(occurred_on,1,length(?))=?", v, v)
}
func Summary(c *C, v string) M {
	m := Totals(c, v)
	i := Num(m["income_cents"])
	b := i - Num(m["expense_cents"])
	m["balance_cents"] = b
	m["savings_rate_bps"] = money.Ratio(b, i, 10000)
	return m
}
func Categories(c *C, v, typ string) M {
	Require(In(typ, "expense income"))
	rows := c.Rows(`select category_id,coalesce(name,'未分类') name,coalesce(icon,'circle') icon,sum(amount_cents) amount_cents,count(*) tx_count from transactions t left join categories k on k.id=t.category_id where t.type=? and substr(occurred_on,1,length(?))=? group by category_id order by amount_cents desc,category_id`, typ, v, v)
	var total int64
	for _, r := range rows {
		total = money.Add(total, Num(r["amount_cents"]))
	}
	for _, r := range rows {
		r["percent"] = float64(money.Ratio(Num(r["amount_cents"]), total, 1000)) / 10
	}
	return M{"total_cents": total, "items": rows}
}
func Register(a API) {
	for _, op := range []string{"overview", "categories", "trend"} {
		a.Route("GET", "/analytics/"+op, func(c *C) any {
			p := c.DefaultQuery("period", "month")
			Require(In(p, "month year"))
			layout := "2006-01"
			if p == "year" {
				layout = "2006"
			}
			v := c.DefaultQuery("value", c.Now.Format(layout))
			t := Date(v, layout)
			if op == "categories" {
				return Categories(c, v, c.DefaultQuery("type", "expense"))
			}
			if op == "trend" {
				rows := []M{}
				for t.Format(layout) == v {
					label := t.Format(time.DateOnly)
					if p == "year" {
						label = label[:7]
						t = t.AddDate(0, 1, 0)
					} else {
						t = t.AddDate(0, 0, 1)
					}
					m := Summary(c, label)
					rows = append(rows, M{"label": label, "income_cents": m["income_cents"], "expense_cents": m["expense_cents"], "balance_cents": m["balance_cents"]})
				}
				return Items(rows)
			}
			m := Summary(c, v)
			prev := Totals(c, t.AddDate(0, 0, -1).Format(layout))
			m["period"] = p
			m["value"] = v
			m["prev_income_cents"] = prev["income_cents"]
			m["prev_expense_cents"] = prev["expense_cents"]
			return m
		})
	}
}
