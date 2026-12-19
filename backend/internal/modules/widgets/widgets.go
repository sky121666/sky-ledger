package widgets

import (
	"personal-ledger/internal/modules/accounts"
	"personal-ledger/internal/modules/analytics"
	"personal-ledger/internal/modules/budgets"
	"personal-ledger/internal/modules/inventory"
	"personal-ledger/internal/modules/ledger"
	"personal-ledger/internal/modules/liabilities"
	. "personal-ledger/internal/platform/httpx"
	"time"
)

func pick(rows []M, n int, keys ...string) []M {
	rows = rows[:min(n, len(rows))]
	for _, r := range rows {
		for k := range r {
			keep := false
			for _, s := range keys {
				if k == s {
					keep = true
				}
			}
			if !keep {
				delete(r, k)
			}
		}
	}
	return rows
}
func bundle(c *C) any {
	v := c.Month()
	m := analytics.Summary(c, v)
	out := M{"month": v, "updated_at": c.Stamp(), "month_income_cents": m["income_cents"], "month_expense_cents": m["expense_cents"], "month_balance_cents": m["balance_cents"], "tx_count": m["tx_count"], "savings_rate_bps": m["savings_rate_bps"], "net_worth": accounts.Net(c, false)}
	b := budgets.Monthly(c, v)
	b["monthly_limit_cents"] = b["limit_cents"]
	delete(b, "limit_cents")
	delete(b, "id")
	out["budget"] = b
	points := []M{}
	for i := -6; i <= 0; i++ {
		s := c.Now.AddDate(0, 0, i).Format(time.DateOnly)
		p := analytics.Totals(c, s)
		delete(p, "tx_count")
		p["date"] = s
		points = append(points, p)
	}
	out["sparkline_7d"] = points
	out["today_expense_cents"] = points[6]["expense_cents"]
	out["top_categories"] = pick(analytics.Categories(c, v, "expense")["items"].([]M), 5, "category_id", "name", "icon", "amount_cents", "percent")
	out["recent_transactions"] = pick(c.Rows(ledger.Select+"where substr(t.occurred_on,1,7)=?"+ledger.Order+"limit 5", v), 5, "id", "type", "amount_cents", "occurred_on", "remark", "category_name", "category_icon", "account_name")
	rows := accounts.List(c, false)
	for _, r := range rows {
		r["is_liability"] = accounts.Debt(r)
	}
	out["accounts_preview"] = pick(rows, 6, "id", "name", "type", "icon", "balance_cents", "is_liability")
	counts := inventory.List(c, "all", "")["counts"].(map[string]int)
	due := liabilities.Due(c, c.Today()[:7])
	out["alerts"] = M{"expired_count": counts["expired"], "expiring_soon_count": counts["expiring"], "restock_count": counts["restock"], "upcoming_bills_count": due["n"], "upcoming_bills_cents": due["amount"]}
	return out
}
func Register(a API) { a.Route("GET", "/widgets/bundle", bundle) }
