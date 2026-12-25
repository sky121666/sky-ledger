package analytics

import (
	"time"

	"sky-ledger/internal/modules/ledger"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
	"sky-ledger/internal/platform/money"
)

func init() { addAnalyticsRoutes(registerYearly) }

func registerYearly(a httpx.API) {
	a.Route("GET", "/analytics/yearly", func(c *httpx.C) (any, error) {
		start, err := httpx.Date(c.DefaultQuery("year", c.Now.Format("2006")), "2006")
		if err != nil || start.Year() == 0 || len(c.QueryArray("year")) > 1 {
			return nil, errs.Invalid()
		}
		return buildYearReport(c.Q, start)
	})
}

type yearTotals struct {
	Year string `json:"year"`
	Totals
	BalanceCents int64 `json:"balance_cents"`
	RefundCount  int64 `json:"refund_count"`
}

type yearMonth struct {
	Point
	RefundCount int64 `json:"refund_count"`
}

type yearReport struct {
	Current           yearTotals  `json:"current"`
	Previous          yearTotals  `json:"previous"`
	Months            []yearMonth `json:"months"`
	IncomeCategories  Breakdown   `json:"income_categories"`
	ExpenseCategories Breakdown   `json:"expense_categories"`
}

// Count ordinary entries once, regardless of split count. Keep refund-only
// months distinguishable from months without any reportable activity.
const yearFlows = `select substr(occurred_on,1,7) label,
	count(*) filter(where refund_of_id is null) tx_count,
	count(*) filter(where refund_of_id is not null) refund_count, ` + sums + `
	from transactions where occurred_on between ? and ?
	and type in ('income','expense') and exclude_from_stats=0
	group by 1 order by 1`

func buildYearReport(q db.Query, start time.Time) (yearReport, error) {
	var report yearReport
	report.Current.Year = start.Format("2006")
	report.Previous.Year = start.AddDate(-1, 0, 0).Format("2006")
	rows, err := db.Select[yearMonth](q, yearFlows, report.Previous.Year+"-01-01", report.Current.Year+"-12-31")
	if err != nil {
		return report, err
	}
	byMonth := make(map[string]yearMonth, len(rows))
	for _, row := range rows {
		byMonth[row.Label] = row
	}
	report.Months = make([]yearMonth, 12)
	for i := range report.Months {
		label := start.AddDate(0, i, 0).Format("2006-01")
		month := byMonth[label]
		month.Label = label
		month.BalanceCents, err = difference(month.IncomeCents, month.ExpenseCents)
		if err != nil {
			return report, err
		}
		report.Months[i] = month
		if err := report.Current.add(month); err != nil {
			return report, err
		}
		if err := report.Previous.add(byMonth[report.Previous.Year+label[4:]]); err != nil {
			return report, err
		}
	}
	// Fetch both income and expense category summaries in one pass.
	summaries, err := ledger.SummarizeCategories(q, report.Current.Year, report.Current.Year+"-99")
	if err != nil {
		return report, err
	}
	report.IncomeCategories, err = buildBreakdown(filterCategorySummaries(summaries, "income"))
	if err != nil {
		return report, err
	}
	report.ExpenseCategories, err = buildBreakdown(filterCategorySummaries(summaries, "expense"))
	return report, err
}

func (total *yearTotals) add(row yearMonth) error {
	var err error
	total.IncomeCents, err = money.Add(total.IncomeCents, row.IncomeCents)
	if err != nil {
		return err
	}
	total.ExpenseCents, err = money.Add(total.ExpenseCents, row.ExpenseCents)
	if err != nil {
		return err
	}
	total.TxCount += row.TxCount
	total.RefundCount += row.RefundCount
	total.BalanceCents, err = difference(total.IncomeCents, total.ExpenseCents)
	return err
}
