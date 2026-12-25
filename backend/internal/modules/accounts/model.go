package accounts

import (
	"sky-ledger/internal/platform/httpx"
)

type Account struct {
	ID                  int64  `json:"id"`
	SyncUID             string `json:"sync_uid,omitempty"`
	Name                string `json:"name"`
	Type                string `json:"type"`
	Icon                string `json:"icon"`
	InitialBalanceCents int64  `json:"initial_balance_cents"`
	BalanceCents        int64  `json:"balance_cents"`
	CreditLimitCents    int64  `json:"credit_limit_cents"`
	Note                string `json:"note"`
	IsArchived          bool   `json:"is_archived"`
	SortOrder           int64  `json:"sort_order"`
}

type Log struct {
	ID                int64  `json:"id"`
	AccountID         int64  `json:"account_id"`
	AccountName       string `json:"account_name"`
	TransactionID     *int64 `json:"transaction_id"`
	Type              string `json:"type"`
	DeltaCents        int64  `json:"delta_cents"`
	BalanceAfterCents int64  `json:"balance_after_cents"`
	OccurredOn        string `json:"occurred_on"`
	Remark            string `json:"remark"`
	CategoryName      string `json:"category_name"`
	CategoryIcon      string `json:"category_icon"`
	CreatedAt         string `json:"created_at"`
}

type Adjustment struct {
	TargetBalanceCents *int64 `json:"target_balance_cents"`
	OccurredOn         string `json:"occurred_on"`
	Remark             string `json:"remark"`
}

type Balance struct {
	Type         string `json:"type"`
	BalanceCents int64  `json:"balance_cents"`
	IsLiability  bool   `json:"is_liability"`
}

type Worth struct {
	TotalAssetsCents      int64 `json:"total_assets_cents"`
	TotalLiabilitiesCents int64 `json:"total_liabilities_cents"`
	NetAssetsCents        int64 `json:"net_assets_cents"`
}

type FullWorth struct {
	Worth
	LendingReceivableCents int64     `json:"lending_receivable_cents"`
	LendingPayableCents    int64     `json:"lending_payable_cents"`
	ByType                 []Balance `json:"by_type"`
}

func Debt(t string) bool { return httpx.In(t, "credit loan") }
