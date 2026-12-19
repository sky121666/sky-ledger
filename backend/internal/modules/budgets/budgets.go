package budgets

import (
	. "personal-ledger/internal/platform/httpx"
	"personal-ledger/internal/platform/money"
)

func calc(c *C, v string, id, limit int64, cat any) M {
	spent := Num(c.One("select coalesce(sum(amount_cents),0) n from transactions where type='expense' and substr(occurred_on,1,7)=? and (? is null or category_id=?)", v, cat, cat)["n"])
	usage := money.Ratio(spent, limit, 100)
	status := "normal"
	switch {
	case limit == 0:
		status = "unset"
	case spent > limit:
		status = "over"
	case usage >= 85:
		status = "near"
	}
	return M{"id": id, "limit_cents": limit, "spent_cents": spent, "remaining_cents": limit - spent, "usage_percent": usage, "status": status}
}
func Monthly(c *C, v string) M {
	var id, limit int64
	if r := c.Rows("select * from budgets where month=? and category_id is null", v); len(r) > 0 {
		id = Num(r[0]["id"])
		limit = Num(r[0]["limit_cents"])
	}
	m := calc(c, v, id, limit, nil)
	days := Date(v, "2006-01").AddDate(0, 1, -1).Day()
	left, elapsed := days, 0
	if v < c.Today()[:7] {
		left, elapsed = 0, days
	} else if v == c.Today()[:7] {
		elapsed = c.Now.Day()
		left = days - elapsed + 1
	}
	m["days_remaining"] = left
	m["month_progress_percent"] = elapsed * 100 / days
	m["daily_available_cents"] = money.Ratio(max(0, Num(m["remaining_cents"])), int64(left), 1)
	return m
}
func Register(a API) {
	a.Route("GET", "/budgets", func(c *C) any {
		v := c.Month()
		out := []M{}
		for _, r := range c.Rows("select b.*,k.name,k.icon from budgets b join categories k on k.id=b.category_id where month=?", v) {
			m := calc(c, v, Num(r["id"]), Num(r["limit_cents"]), r["category_id"])
			m["category_id"] = r["category_id"]
			m["category_name"] = r["name"]
			m["category_icon"] = r["icon"]
			out = append(out, m)
		}
		return M{"month": v, "monthly": Monthly(c, v), "categories": out}
	})
	for _, scope := range []string{"monthly", "categories"} {
		a.Route("PUT", "/budgets/"+scope, func(c *C) any {
			v := Str(c.B["month"])
			Date(v, "2006-01")
			var cat any
			if scope == "categories" {
				cat = Num(c.B["category_id"])
				Require(c.GetRow("categories", Num(cat))["type"] == "expense")
			}
			limit := Num(c.B["limit_cents"])
			Require(limit >= 0)
			return c.One("insert into budgets(month,category_id,limit_cents) values(?,?,?) on conflict do update set limit_cents=excluded.limit_cents returning *", v, cat, limit)
		})
	}
	a.DeleteRow("/budgets", "budgets")
}
