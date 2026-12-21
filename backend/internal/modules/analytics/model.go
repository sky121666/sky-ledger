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
	CategoryID  *int64  `json:"category_id"`
	Name        string  `json:"name"`
	Icon        string  `json:"icon"`
	AmountCents int64   `json:"amount_cents"`
	Percent     float64 `json:"percent"`
	TxCount     int64   `json:"tx_count"`
}

type Breakdown struct {
	TotalCents int64      `json:"total_cents"`
	Items      []Category `json:"items"`
}

type period struct {
	kind, value, layout string
	start               time.Time
}

func (p period) previous() string {
	if p.kind == "year" {
		return p.start.AddDate(-1, 0, 0).Format(p.layout)
	}
	return p.start.AddDate(0, -1, 0).Format(p.layout)
}
