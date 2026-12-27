package model

import (
	"encoding/json"
	"strings"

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
	CategoryColor string `json:"category_color,omitempty"`
	CreatedAt     string `json:"created_at"`
	UpdatedAt     string `json:"updated_at"`
}

func InputFrom(b httpx.Patch) (Input, error) {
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

func DedupPayloadConflicts(existing Transaction, incoming Input) bool {
	if incoming.Type != "" && existing.Type != incoming.Type {
		return true
	}
	if incoming.AmountCents > 0 && existing.AmountCents != incoming.AmountCents {
		return true
	}
	if incoming.AccountID > 0 && existing.AccountID != incoming.AccountID {
		return true
	}
	if incoming.ToAccountID != nil && !PtrIntEqual(existing.ToAccountID, incoming.ToAccountID) {
		return true
	}
	if strings.TrimSpace(incoming.OccurredOn) != "" && existing.OccurredOn != incoming.OccurredOn {
		return true
	}
	return false
}

// CheckReplay verifies explicit transaction fields even for a response found
// by an older Idempotency-Key entry rather than the live client_key.
func (t Transaction) CheckReplay(b Input) error {
	if DedupPayloadConflicts(t, b) {
		return errs.Conflict("幂等键或外部单号已用于不同交易")
	}
	return nil
}
