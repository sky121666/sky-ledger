package liabilities

import "sky-ledger/internal/platform/installment"

type Plan struct {
	ID          int64  `json:"id"`
	SyncUID     string `json:"sync_uid,omitempty"`
	Name        string `json:"name"`
	AccountID   *int64 `json:"account_id"`
	AccountName string `json:"account_name"`
	installment.Schedule
	Status string `json:"status"`
	Note   string `json:"note"`
}

type Record struct {
	ID          int64  `json:"id"`
	LendingID   int64  `json:"lending_id"`
	AmountCents int64  `json:"amount_cents"`
	AccountID   *int64 `json:"account_id"`
	OccurredOn  string `json:"occurred_on"`
	Remark      string `json:"remark"`
}

type Lending struct {
	ID             int64    `json:"id"`
	SyncUID        string   `json:"sync_uid,omitempty"`
	Direction      string   `json:"direction"`
	Counterparty   string   `json:"counterparty"`
	PrincipalCents int64    `json:"principal_cents"`
	RemainingCents int64    `json:"remaining_cents"`
	DueDate        string   `json:"due_date"`
	Status         string   `json:"status"`
	Note           string   `json:"note"`
	Records        []Record `json:"records"`
}

type Payment struct {
	AmountCents   int64  `json:"amount_cents"`
	FromAccountID int64  `json:"from_account_id"`
	AccountID     int64  `json:"account_id"`
	OccurredOn    string `json:"occurred_on"`
	Remark        string `json:"remark"`
}

type Due struct {
	UpcomingBillsCount int64 `json:"upcoming_bills_count"`
	UpcomingBillsCents int64 `json:"upcoming_bills_cents"`
}

type Overview struct {
	ActivePlansCount        int64 `json:"active_plans_count"`
	TotalRemainingDebtCents int64 `json:"total_remaining_debt_cents"`
	MonthlyDueCents         int64 `json:"monthly_due_cents"`
	ReceivableCents         int64 `json:"receivable_cents"`
	PayableCents            int64 `json:"payable_cents"`
}
