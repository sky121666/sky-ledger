package budgets

import (
	"sky-ledger/internal/platform/httpx"
	"sky-ledger/internal/platform/money"
)

func (b *Budget) calculate() error {
	b.RemainingCents = b.LimitCents - b.SpentCents
	usage, e := money.Ratio(b.SpentCents, b.LimitCents, 100)
	if e != nil {
		return e
	}
	b.UsagePercent = usage
	switch {
	case b.LimitCents == 0:
		b.Status = "unset"
	case b.SpentCents > b.LimitCents:
		b.Status = "over"
	case usage >= 85:
		b.Status = "near"
	default:
		b.Status = "normal"
	}
	return nil
}

func Monthly(c *httpx.C, v string, spent int64) (Month, error) {
	var m Month
	t, e := httpx.Date(v, "2006-01")
	if e != nil {
		return m, e
	}
	m.Budget, e = monthly(c.Q, v)
	if e != nil {
		return m, e
	}
	m.SpentCents = max(0, spent)
	if e = m.calculate(); e != nil {
		return m, e
	}
	days := t.AddDate(0, 1, -1).Day()
	left, elapsed := days, 0
	if v < c.Today()[:7] {
		left, elapsed = 0, days
	} else if v == c.Today()[:7] {
		elapsed = c.Now.Day()
		left = days - elapsed + 1
	}
	m.DaysRemaining = left
	m.MonthProgressPercent = elapsed * 100 / days
	if left > 0 {
		m.DailyAvailableCents = max(0, m.RemainingCents) / int64(left)
	}
	return m, nil
}
