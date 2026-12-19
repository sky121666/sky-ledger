package widgets

import (
	"sky-ledger/internal/modules/accounts"
	"sky-ledger/internal/modules/analytics"
	"sky-ledger/internal/modules/budgets"
	"sky-ledger/internal/platform/httpx"
)

func snapshot(c *httpx.C, v string) (bundle, error) {
	var out bundle
	m, e := analytics.Summarize(c.Q, v)
	if e != nil {
		return out, e
	}
	out.Month = v
	out.UpdatedAt = c.Stamp()
	out.MonthIncomeCents = m.IncomeCents
	out.MonthExpenseCents = m.ExpenseCents
	out.MonthBalanceCents = m.BalanceCents
	out.TxCount = m.TxCount
	out.SavingsRateBps = m.SavingsRateBps
	b, e := budgets.Monthly(c, v, m.ExpenseCents)
	if e != nil {
		return out, e
	}
	out.Budget = budget{b.LimitCents, b.SpentCents, b.RemainingCents, b.UsagePercent, b.Progress, b.Status}
	trend, e := analytics.Trend(c.Q, c.Now.AddDate(0, 0, -6), 7, false)
	if e != nil {
		return out, e
	}
	for _, r := range trend {
		out.Sparkline = append(out.Sparkline, point{r.Label, r.Flow})
	}
	out.TodayExpenseCents = trend[6].ExpenseCents
	cats, e := analytics.Categories(c.Q, v, "expense")
	if e != nil {
		return out, e
	}
	out.TopCategories = []category{}
	for _, r := range cats.Items[:min(5, len(cats.Items))] {
		out.TopCategories = append(out.TopCategories, category{r.CategoryID, r.Name, r.Icon, r.AmountCents, r.Percent})
	}
	n, e := accounts.Net(c.Q, false)
	if e != nil {
		return out, e
	}
	out.NetWorth = n.Worth
	out.RecentTransactions, e = recentRows(c.Q, v)
	if e != nil {
		return out, e
	}
	out.AccountsPreview, e = previews(c.Q)
	if e != nil {
		return out, e
	}
	out.Alerts, e = loadAlerts(c)
	return out, e
}
