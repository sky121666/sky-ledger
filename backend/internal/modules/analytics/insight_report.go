package analytics

import (
	"cmp"
	"slices"
	"time"

	"sky-ledger/internal/modules/ledger"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
	"sky-ledger/internal/platform/money"
)

type reportPeriod struct {
	insightTotals
	StartOn string `json:"start_on"`
	EndOn   string `json:"end_on"`
}

type insightCategory struct {
	CategoryID    *int64 `json:"category_id"`
	Name          string `json:"name"`
	ExpenseCents  int64  `json:"expense_cents"`
	PreviousCents int64  `json:"previous_cents"`
	ChangeCents   int64  `json:"change_cents"`
	LimitCents    int64  `json:"limit_cents"`
}

type monthInsights struct {
	Current     reportPeriod      `json:"current"`
	Previous    reportPeriod      `json:"previous"`
	LastYear    reportPeriod      `json:"last_year"`
	LimitCents  int64             `json:"limit_cents"`
	FixedCents  int64             `json:"fixed_cents"`
	FixedCount  int               `json:"fixed_count"`
	Categories  []insightCategory `json:"categories"`
	Alerts      []insightAlert    `json:"alerts"`
	AlertCount  int               `json:"alert_count"`
	SampleCount int               `json:"sample_count"`
}

func comparableMonth(first time.Time, day int) reportPeriod {
	end := first.AddDate(0, 1, -1)
	if day > 0 && day < end.Day() {
		end = first.AddDate(0, 0, day-1)
	}
	return reportPeriod{StartOn: first.Format(time.DateOnly), EndOn: end.Format(time.DateOnly)}
}

func monthlyInsights(c *httpx.C) (any, error) {
	month, err := c.Month()
	if err != nil || month[:4] == "0000" || month > c.Today()[:7] || len(c.QueryArray("month")) > 1 {
		return nil, errs.BadRequest("请选择当月或过去的月份")
	}
	first, _ := time.Parse("2006-01", month)
	day := 0
	if month == c.Today()[:7] && c.Now.Day() < first.AddDate(0, 1, -1).Day() {
		day = c.Now.Day()
	}
	out := monthInsights{
		Current: comparableMonth(first, day), Previous: comparableMonth(first.AddDate(0, -1, 0), day),
		LastYear:   comparableMonth(first.AddDate(-1, 0, 0), day),
		Categories: []insightCategory{}, Alerts: []insightAlert{},
	}
	rules, err := readInsightRules(c.Q)
	if err != nil {
		return nil, err
	}
	rows, err := insightTransactions(c.Q, first.AddDate(0, -3, 0).Format(time.DateOnly), out.Current.EndOn)
	if err != nil {
		return nil, err
	}
	for _, r := range rows {
		switch {
		case r.OccurredOn >= out.Current.StartOn:
			if err = out.Current.add(r.insightDetail); err != nil {
				return nil, err
			}
			if rules.fixed(r) {
				if r.RefundOfID == nil {
					out.FixedCount++
				}
				out.FixedCents, err = money.Add(out.FixedCents, r.AmountCents)
				if err != nil {
					return nil, err
				}
			}
		case r.OccurredOn >= out.Previous.StartOn && r.OccurredOn <= out.Previous.EndOn:
			if err = out.Previous.add(r.insightDetail); err != nil {
				return nil, err
			}
		}
	}
	last, err := insightTransactions(c.Q, out.LastYear.StartOn, out.LastYear.EndOn)
	if err != nil {
		return nil, err
	}
	for _, r := range last {
		if err = out.LastYear.add(r.insightDetail); err != nil {
			return nil, err
		}
	}
	if err = out.categoryChanges(c.Q, month); err != nil {
		return nil, err
	}
	if err = out.detect(c.Q, rows, rules); err != nil {
		return nil, err
	}
	return out, nil
}

func (out *monthInsights) categoryChanges(q db.Query, month string) error {
	rows, err := ledger.CategoryAllocations(q, out.Previous.StartOn, out.Current.EndOn)
	if err != nil {
		return err
	}
	byID := map[int64]insightCategory{}
	for _, r := range rows {
		if r.Type != "expense" {
			continue
		}
		id := int64(0)
		if r.CategoryID != nil {
			id = *r.CategoryID
		}
		cat := byID[id]
		cat.Name, cat.CategoryID = r.CategoryName, r.CategoryID
		switch {
		case r.OccurredOn >= out.Current.StartOn:
			cat.ExpenseCents, err = money.Add(cat.ExpenseCents, r.AmountCents)
		case r.OccurredOn <= out.Previous.EndOn:
			cat.PreviousCents, err = money.Add(cat.PreviousCents, r.AmountCents)
		default:
			continue
		}
		if err != nil {
			return err
		}
		byID[id] = cat
	}
	budgets, err := db.Select[insightCategory](q, "select category_id,limit_cents from budgets where month=?", month)
	if err != nil {
		return err
	}
	for _, b := range budgets {
		if b.CategoryID == nil {
			out.LimitCents = b.LimitCents
			continue
		}
		if cat, ok := byID[*b.CategoryID]; ok {
			cat.LimitCents = b.LimitCents
			byID[*b.CategoryID] = cat
		}
	}
	for _, cat := range byID {
		cat.ChangeCents, err = difference(cat.ExpenseCents, cat.PreviousCents)
		if err != nil {
			return err
		}
		out.Categories = append(out.Categories, cat)
	}
	slices.SortFunc(out.Categories, func(a, b insightCategory) int {
		return cmp.Or(cmp.Compare(b.ChangeCents, a.ChangeCents), cmp.Compare(a.Name, b.Name))
	})
	return nil
}
