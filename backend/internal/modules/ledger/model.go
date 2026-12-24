package ledger

import (
	"encoding/json"

	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

type Tags []string

func (t *Tags) Scan(v any) error {
	s, ok := v.(string)
	if !ok {
		return errs.Invalid()
	}
	return json.Unmarshal([]byte(s), t)
}

type Input struct {
	Type             string `json:"type"`
	AmountCents      int64  `json:"amount_cents"`
	AccountID        int64  `json:"account_id"`
	ToAccountID      *int64 `json:"to_account_id"`
	CategoryID       *int64 `json:"category_id"`
	Tags             Tags   `json:"tags"`
	OccurredOn       string `json:"occurred_on"`
	Remark           string `json:"remark"`
	ClientKey        string `json:"client_key"`
	ExternalSource   string `json:"external_source"`
	ExternalRef      string `json:"external_ref"`
	ExcludeFromStats bool   `json:"exclude_from_stats"`
	RefundOfID       *int64 `json:"refund_of_id"`
	BaseUpdatedAt    string `json:"base_updated_at,omitempty"`
	ForceDuplicate   bool   `json:"force_duplicate,omitempty"`
	UseCategoryRules bool   `json:"use_category_rules,omitempty"`
}

type Transaction struct {
	Input
	ID            int64  `json:"id"`
	FileCount     int    `json:"file_count"`
	RefundedCents int64  `json:"refunded_cents"`
	SuspectOfID   *int64 `json:"suspect_of_id"`
	AccountName   string `json:"account_name"`
	ToAccountName string `json:"to_account_name"`
	CategoryName  string `json:"category_name"`
	CategoryIcon  string `json:"category_icon"`
	CreatedAt     string `json:"created_at"`
	UpdatedAt     string `json:"updated_at"`
}

type result struct {
	httpx.Page
	Items        []Transaction `json:"items"`
	IncomeCents  int64         `json:"income_cents"`
	ExpenseCents int64         `json:"expense_cents"`
}

type batch struct {
	IDs []int64 `json:"ids"`
}

type batchUpdateRequest struct {
	IDs              []int64  `json:"ids"`
	AccountID        *int64   `json:"account_id"`
	CategoryID       *int64   `json:"category_id"`
	ClearCategory    bool     `json:"clear_category"`
	AddTags          []string `json:"add_tags"`
	RemoveTags       []string `json:"remove_tags"`
	ExcludeFromStats *bool    `json:"exclude_from_stats"`
}

type csvRequest struct {
	CSVContent           string           `json:"csv_content"`
	DefaultAccountID     int64            `json:"default_account_id"`
	AutoMatchAccount     *bool            `json:"auto_match_account"`
	SkipManualDuplicates *bool            `json:"skip_manual_duplicates"`
	DryRun               bool             `json:"dry_run"`
	ForceRowKeys         []string         `json:"force_row_keys"`
	CategoryOverrides    map[string]int64 `json:"category_overrides"`
}

type stored struct {
	ID   int64  `json:"id"`
	Body string `json:"body"`
}

func inputFrom(b httpx.Patch) (Input, error) {
	var v Input
	raw, e := json.Marshal(b)
	if e != nil {
		return v, e
	}
	if json.Unmarshal(raw, &v) != nil {
		return v, errs.Invalid()
	}
	return v, nil
}
