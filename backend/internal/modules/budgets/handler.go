package budgets

import (
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

type budgetList struct {
	Month      string     `json:"month"`
	Monthly    Month      `json:"monthly"`
	Categories []Category `json:"categories"`
}

func list(c *httpx.C) (any, error) {
	v, e := c.Month()
	if e != nil {
		return nil, e
	}
	return loadBudgets(c, v)
}

func loadBudgets(c *httpx.C, v string) (*budgetList, error) {
	var spent int64
	if e := c.Q.QueryRow("select coalesce(sum(case when type='expense' and exclude_from_stats=0 then amount_cents when type='income' and refund_of_id is not null and exclude_from_stats=0 then -amount_cents else 0 end),0) from transactions where occurred_on between ? and ?", v, v+"-99").Scan(&spent); e != nil {
		return nil, e
	}
	m, e := Monthly(c, v, spent)
	if e != nil {
		return nil, e
	}
	rows, e := categories(c.Q, v)
	if e != nil {
		return nil, e
	}
	for i := range rows {
		if e = rows[i].calculate(); e != nil {
			return nil, e
		}
	}
	return &budgetList{v, m, rows}, nil
}

func Register(a httpx.API) {
	registerPlans(a)
	a.Route("GET", "/budgets", list)
	for _, scope := range []string{"monthly", "categories"} {
		a.Route("PUT", "/budgets/"+scope, func(c *httpx.C) (any, error) {
			b, e := httpx.Bind[input](c)
			if e != nil {
				return nil, e
			}
			if _, e = httpx.Date(b.Month, "2006-01"); e != nil {
				return nil, e
			}
			if b.LimitCents == nil || *b.LimitCents < 0 {
				return nil, errs.Invalid()
			}
			if scope == "categories" {
				if b.CategoryID == nil {
					return nil, errs.Invalid()
				}
			} else {
				b.CategoryID = nil
			}
			return UpsertSync(c, "", b)
		})
	}
	a.Route("DELETE", "/budgets/:id", func(c *httpx.C) (any, error) {
		var uid string
		if e := c.Q.QueryRow("select sync_uid from budgets where id=?", c.ID).Scan(&uid); e != nil {
			return nil, e
		}
		out, e := c.Remove("budgets")
		if e != nil {
			return nil, e
		}
		if e := appendBudgetSync(c, c.ID, uid, "delete", nil); e != nil {
			return nil, e
		}
		return out, nil
	})
}
