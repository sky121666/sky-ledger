package budgets

type Budget struct {
	ID             int64  `json:"id"`
	LimitCents     int64  `json:"limit_cents"`
	SpentCents     int64  `json:"spent_cents"`
	RemainingCents int64  `json:"remaining_cents"`
	UsagePercent   int64  `json:"usage_percent"`
	Status         string `json:"status"`
}

type Category struct {
	Budget
	CategoryID    int64  `json:"category_id"`
	CategoryName  string `json:"category_name"`
	CategoryIcon  string `json:"category_icon"`
	CategoryColor string `json:"category_color,omitempty"`
}

type Progress struct {
	MonthProgressPercent int   `json:"month_progress_percent"`
	DaysRemaining        int   `json:"days_remaining"`
	DailyAvailableCents  int64 `json:"daily_available_cents"`
}

type Month struct {
	Budget
	Progress
}

type SyncInput struct {
	Month      string `json:"month"`
	CategoryID *int64 `json:"category_id"`
	LimitCents *int64 `json:"limit_cents"`
}

type SyncRow struct {
	ID      int64  `json:"id"`
	SyncUID string `json:"sync_uid,omitempty"`
	SyncInput
}

type input = SyncInput
type row = SyncRow
