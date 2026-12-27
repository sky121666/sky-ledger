package widgets

import (
	"sky-ledger/internal/modules/accounts"
	"sky-ledger/internal/modules/analytics"
	"sky-ledger/internal/modules/budgets"
	"sky-ledger/internal/modules/inventory"
	"sky-ledger/internal/modules/liabilities"
)

type point struct {
	Date string `json:"date"`
	analytics.Flow
}

type category struct {
	CategoryID    *int64  `json:"category_id"`
	Name          string  `json:"name"`
	Icon          string  `json:"icon"`
	CategoryColor string  `json:"category_color,omitempty"`
	AmountCents   int64   `json:"amount_cents"`
	Percent       float64 `json:"percent"`
}

type recent struct {
	ID            int64  `json:"id"`
	ClientKey     string `json:"client_key,omitempty"`
	Type          string `json:"type"`
	AmountCents   int64  `json:"amount_cents"`
	OccurredOn    string `json:"occurred_on"`
	Remark        string `json:"remark"`
	CategoryName  string `json:"category_name"`
	CategoryIcon  string `json:"category_icon"`
	CategoryColor string `json:"category_color,omitempty"`
	AccountName   string `json:"account_name"`
	ToAccountName string `json:"to_account_name"`
}

type preview struct {
	ID           int64  `json:"id"`
	Name         string `json:"name"`
	Type         string `json:"type"`
	Icon         string `json:"icon"`
	BalanceCents int64  `json:"balance_cents"`
	IsLiability  bool   `json:"is_liability"`
}

type budget struct {
	MonthlyLimitCents int64 `json:"monthly_limit_cents"`
	SpentCents        int64 `json:"spent_cents"`
	RemainingCents    int64 `json:"remaining_cents"`
	UsagePercent      int64 `json:"usage_percent"`
	budgets.Progress
	Status string `json:"status"`
}

type alerts struct {
	inventory.Alerts
	liabilities.Due
}

type goalPreview struct {
	ID          int64  `json:"id"`
	Name        string `json:"name"`
	TargetCents int64  `json:"target_cents"`
	SavedCents  int64  `json:"saved_cents"`
	DueOn       string `json:"due_on"`
	Completed   bool   `json:"completed"`
}

type Bundle struct {
	Month                 string         `json:"month"`
	UpdatedAt             string         `json:"updated_at"`
	TodayExpenseCents     int64          `json:"today_expense_cents"`
	MonthIncomeCents      int64          `json:"month_income_cents"`
	MonthExpenseCents     int64          `json:"month_expense_cents"`
	MonthBalanceCents     int64          `json:"month_balance_cents"`
	PrevMonthIncomeCents  int64          `json:"prev_month_income_cents"`
	PrevMonthExpenseCents int64          `json:"prev_month_expense_cents"`
	ActiveDays            int64          `json:"active_days"`
	StreakDays            int64          `json:"streak_days"`
	GoalsPreview          []goalPreview  `json:"goals_preview"`
	TxCount               int64          `json:"tx_count"`
	SavingsRateBps        int64          `json:"savings_rate_bps"`
	Budget                budget         `json:"budget"`
	Sparkline             []point        `json:"sparkline_7d"`
	MonthTrend            []point        `json:"month_trend"`
	TopCategories         []category     `json:"top_categories"`
	RecentTransactions    []recent       `json:"recent_transactions"`
	NetWorth              accounts.Worth `json:"net_worth"`
	AccountsPreview       []preview      `json:"accounts_preview"`
	Alerts                alerts         `json:"alerts"`
}

type bundle = Bundle
