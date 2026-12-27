package bank

type bankEntry struct {
	OccurredOn string `json:"occurred_on"`
	Type       string `json:"type"`
	Amount     int64  `json:"amount_cents"`
	Remark     string `json:"remark"`
	Reference  string `json:"reference"`
}

type bankLine struct {
	bankEntry
	LineNo         int    `json:"line_no"`
	Status         string `json:"status"`
	Reason         string `json:"reason"`
	Locked         bool   `json:"locked"`
	Recommendation int64  `json:"recommended_id,omitempty"`
	PriorID        int64  `json:"prior_report_id,omitempty"`
	Action         string `json:"action,omitempty"`
	TransactionID  int64  `json:"transaction_id,omitempty"`
	ReleasedAt     string `json:"released_at,omitempty"`
	CategoryID         *int64 `json:"category_id,omitempty"`
	CategoryName       string `json:"category_name,omitempty"`
	PaymentMethod      string `json:"payment_method,omitempty"`
	PaymentChannel     string `json:"payment_channel,omitempty"`
	SuggestedAccountID *int64 `json:"suggested_account_id,omitempty"`
	AccountID          *int64 `json:"account_id,omitempty"`
	key                string
	similar            bool
}

type bankTx struct {
	bankEntry
	ID      int64  `json:"id"`
	Source  string `json:"source"`
	Updated string `json:"updated_at"`
	Status  string `json:"status"`
	PriorID int64  `json:"prior_report_id,omitempty"`
}

type bankSummary struct {
	ID         int64  `json:"id"`
	AccountID  int64  `json:"account_id"`
	Name       string `json:"account_name"`
	Start      string `json:"start_on"`
	End        string `json:"end_on"`
	Closing    int64  `json:"closing_cents"`
	Ledger     int64  `json:"ledger_cents"`
	Difference int64  `json:"difference_cents"`
	Imported   int    `json:"imported"`
	Created    string `json:"created_at"`
}

type bankReport struct {
	bankSummary
	Format         string     `json:"format"`
	PaymentChannel string     `json:"payment_channel,omitempty"`
	Debt           bool       `json:"is_debt"`
	Before       int64      `json:"before_cents"`
	Outside      int        `json:"outside_count"`
	Lines        []bankLine `json:"lines"`
	Transactions []bankTx   `json:"transactions"`
	Token        string     `json:"preview_token,omitempty"`
	Expires      string     `json:"expires_at,omitempty"`
}

type bankDecision struct {
	LineNo         int    `json:"line_no"`
	Action         string `json:"action"`
	TransactionID  int64  `json:"transaction_id"`
	AccountID      *int64 `json:"account_id,omitempty"`
	PaymentChannel string `json:"payment_channel,omitempty"`
}
type bankConfirmation struct {
	bankRequest
	Token     string         `json:"preview_token"`
	Decisions []bankDecision `json:"decisions"`
}
