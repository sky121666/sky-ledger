package ledger

import (
	"sky-ledger/internal/modules/ledger/model"
	"sky-ledger/internal/platform/httpx"
)

type Tags = model.Tags
type Input = model.Input
type Transaction = model.Transaction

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

type stored struct {
	ID      int64  `json:"id"`
	Body    string `json:"body"`
	SyncUID string `json:"sync_uid,omitempty"`
}

func inputFrom(b httpx.Patch) (Input, error) {
	return model.InputFrom(b)
}

func digest(v any) string {
	return model.Digest(v)
}

func fingerprint(t Transaction) string {
	return model.Fingerprint(t)
}
