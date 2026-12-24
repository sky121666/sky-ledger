package widgets

import (
	"sky-ledger/internal/modules/accounts"
	"sky-ledger/internal/modules/analytics"
	"sky-ledger/internal/modules/budgets"
	"sky-ledger/internal/platform/httpx"
	"sky-ledger/internal/platform/money"
)

func snapshot(c *httpx.C, v string) (bundle, error) {
	month, e := httpx.Date(v, "2006-01")
	if e != nil {
		return bundle{}, e
	}
	out, e := monthTotals(c.Q, month.AddDate(0, -1, 0).Format("2006-01"), v)
	if e != nil {
		return bundle{}, e
	}
	out.Month = v
	out.MonthBalanceCents = out.MonthIncomeCents - out.MonthExpenseCents
	out.SavingsRateBps, e = money.Ratio(out.MonthBalanceCents, out.MonthIncomeCents, 10000)
	if e != nil {
		return bundle{}, e
	}
	b, e := budgets.Monthly(c, v, out.MonthExpenseCents)
	if e != nil {
		return bundle{}, e
	}
	out.Budget = budget{b.LimitCents, b.SpentCents, b.RemainingCents, b.UsagePercent, b.Progress, b.Status}
	cats, e := analytics.Categories(c.Q, v, "expense")
	if e != nil {
		return bundle{}, e
	}
	trend, e := analytics.Trend(c.Q, c.Now.AddDate(0, 0, -6), 7, false)
	if e != nil {
		return bundle{}, e
	}
	out.TodayExpenseCents = trend[6].ExpenseCents
	out.StreakDays, e = streakDays(c)
	if e != nil {
		return bundle{}, e
	}
	out.GoalsPreview, e = goalPreviews(c.Q)
	if e != nil {
		return bundle{}, e
	}
	n, e := accounts.Net(c.Q, true)
	if e != nil {
		return bundle{}, e
	}
	out.NetWorth = n.Worth
	out.RecentTransactions, e = recentRows(c.Q, v)
	if e != nil {
		return bundle{}, e
	}
	out.AccountsPreview, e = previews(c.Q)
	if e != nil {
		return bundle{}, e
	}
	out.Alerts, e = loadAlerts(c)
	if e != nil {
		return bundle{}, e
	}
	out.UpdatedAt = c.Stamp()
	out.TopCategories = []category{}
	for _, r := range trend {
		out.Sparkline = append(out.Sparkline, point{r.Label, r.Flow})
	}
	for _, r := range cats.Items[:min(5, len(cats.Items))] {
		out.TopCategories = append(out.TopCategories, category{r.CategoryID, r.Name, r.Icon, r.AmountCents, r.Percent})
	}
	return out, nil
}
