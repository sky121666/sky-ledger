package analytics

import "time"

type Flow struct {
	IncomeCents  int64 `json:"income_cents"`
	ExpenseCents int64 `json:"expense_cents"`
}

type Totals struct {
	Flow
	TxCount int64 `json:"tx_count"`
}

type Summary struct {
	Totals
	BalanceCents   int64 `json:"balance_cents"`
	SavingsRateBps int64 `json:"savings_rate_bps"`
}

type Overview struct {
	Summary
	Period           string `json:"period"`
	Value            string `json:"value"`
	PrevIncomeCents  int64  `json:"prev_income_cents"`
	PrevExpenseCents int64  `json:"prev_expense_cents"`
}

type Point struct {
	TxCount int64 `json:"tx_count"`
	Flow
	Label        string `json:"label"`
	BalanceCents int64  `json:"balance_cents"`
}

type Category struct {
	CategoryID    *int64  `json:"category_id"`
	Name          string  `json:"name"`
	Icon          string  `json:"icon"`
	CategoryColor string  `json:"category_color,omitempty"`
	AmountCents   int64   `json:"amount_cents"`
	Percent       float64 `json:"percent"`
	TxCount       int64   `json:"tx_count"`
}

type Breakdown struct {
	TotalCents int64      `json:"total_cents"`
	Items      []Category `json:"items"`
}

type CategoryTrendPoint struct {
	Month       string `json:"month"`
	AmountCents int64  `json:"amount_cents"`
	TxCount     int64  `json:"tx_count"`
}

type CategoryTrendResult struct {
	CategoryID    *int64               `json:"category_id"`
	Name          string               `json:"name"`
	Icon          string               `json:"icon"`
	CategoryColor string               `json:"category_color,omitempty"`
	Type          string               `json:"type"`
	Months     int                  `json:"months"`
	EndMonth   string               `json:"end_month"`
	TotalCents int64                `json:"total_cents"`
	AvgCents   int64                `json:"avg_cents"`
	Items      []CategoryTrendPoint `json:"items"`
}

type period struct {
	kind, value string
	start, end  time.Time
}

func (p period) startISO() string { return p.start.Format(time.DateOnly) }
func (p period) endISO() string   { return p.end.Format(time.DateOnly) }
func (p period) spanDays() int    { return int(p.end.Sub(p.start)/(24*time.Hour)) + 1 }

func (p period) prevRange() (string, string) {
	start := p.start.AddDate(0, 0, -p.spanDays())
	switch p.kind {
	case "month":
		start = p.start.AddDate(0, -1, 0)
	case "year":
		start = p.start.AddDate(-1, 0, 0)
	}
	return start.Format(time.DateOnly), p.start.AddDate(0, 0, -1).Format(time.DateOnly)
}

func monthStart(t time.Time) time.Time {
	return time.Date(t.Year(), t.Month(), 1, 0, 0, 0, 0, time.UTC)
}

func (p period) calendarEnd() time.Time {
	if p.kind == "year" {
		return p.start.AddDate(1, 0, -1)
	}
	return p.start.AddDate(0, 1, -1)
}
