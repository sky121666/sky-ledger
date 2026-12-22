package ledger

import (
	"encoding/hex"
	"encoding/json"
	"time"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

func historySnapshot(raw string, id int64) (*Transaction, error) {
	if raw == "null" {
		return nil, nil
	}
	var t Transaction
	if json.Unmarshal([]byte(raw), &t) != nil || t.ID != id || id <= 0 ||
		!httpx.In(t.Type, "income expense transfer") || t.AmountCents <= 0 || t.AccountID <= 0 ||
		t.Tags == nil || t.UseCategoryRules || t.ForceDuplicate || t.BaseUpdatedAt != "" ||
		(t.Type == "transfer") != (t.ToAccountID != nil) ||
		t.ToAccountID != nil && (*t.ToAccountID <= 0 || *t.ToAccountID == t.AccountID || t.CategoryID != nil) ||
		t.CategoryID != nil && *t.CategoryID <= 0 ||
		t.SuspectOfID != nil && (*t.SuspectOfID <= 0 || *t.SuspectOfID == id) ||
		t.RefundOfID != nil && (*t.RefundOfID <= 0 || *t.RefundOfID == id || t.Type != "income" || t.CategoryID != nil) {
		return nil, errs.Invalid()
	}
	// The stored value comes from json.Marshal(Transaction). Reject omitted,
	// duplicate and unrecognized fields, including any client-only switches.
	if canonical, e := json.Marshal(t); e != nil || string(canonical) != raw {
		return nil, errs.Invalid()
	}
	if _, e := httpx.Date(t.OccurredOn, time.DateOnly); e != nil {
		return nil, e
	}
	for _, stamp := range []string{t.CreatedAt, t.UpdatedAt} {
		if _, e := time.Parse(time.RFC3339, stamp); e != nil {
			return nil, errs.Invalid()
		}
	}
	for _, key := range []string{t.ClientKey, t.ExternalRef, t.ExternalSource} {
		if normalized, e := validateSyncKey(key); e != nil || normalized != key {
			return nil, errs.Invalid()
		}
	}
	if source, e := normalizeExternalSource(t.ExternalSource); e != nil || source != t.ExternalSource {
		return nil, errs.Invalid()
	}
	return &t, nil
}

func (r historyRow) snapshots() (*Transaction, *Transaction, error) {
	stamp, err := time.Parse(time.RFC3339, r.RecordedAt)
	if err != nil || stamp.UTC().Format(time.RFC3339) != r.RecordedAt || r.ID <= 0 ||
		!httpx.In(r.Action, "create update delete merge undo rollback restore") {
		return nil, nil, errs.Invalid()
	}
	expiry := ""
	if httpx.In(r.Action, "delete merge undo") {
		expiry = stamp.Add(historyRetention).Format(time.RFC3339)
	}
	if expiry != r.ExpiresAt {
		return nil, nil, errs.Invalid()
	}
	if r.Action == "delete" {
		if _, e := hex.DecodeString(r.ClaimsDigest); e != nil || len(r.ClaimsDigest) != 64 {
			return nil, nil, errs.Invalid()
		}
	} else if r.ClaimsDigest != "" {
		return nil, nil, errs.Invalid()
	}
	before, e := historySnapshot(r.BeforeJSON, r.TransactionID)
	if e != nil || (before == nil) != httpx.In(r.Action, "create restore") {
		return nil, nil, errs.Invalid()
	}
	after, e := historySnapshot(r.AfterJSON, r.TransactionID)
	if e != nil || (after == nil) != (expiry != "") {
		return nil, nil, errs.Invalid()
	}
	if before != nil && after != nil && !validHistoryTransition(before, after) {
		return nil, nil, errs.Invalid()
	}
	return before, after, nil
}

func validHistoryTransition(before, after *Transaction) bool {
	b, _ := time.Parse(time.RFC3339, before.UpdatedAt)
	a, _ := time.Parse(time.RFC3339, after.UpdatedAt)
	return before.CreatedAt == after.CreatedAt && before.ClientKey == after.ClientKey && a.After(b)
}

// ValidateHistory checks archive chains without replaying writes. The first
// event can be an edit/deletion of a transaction predating this feature.
// Display names and the aggregate refunded amount are derived, not identity.
func ValidateHistory(q db.Query) error {
	live, err := db.Select[Transaction](q, "select * from transactions where exists(select 1 from transaction_history h where h.transaction_id=transactions.id)")
	if err != nil {
		return err
	}
	current := make(map[int64]string, len(live))
	for _, t := range live {
		current[t.ID] = fingerprint(t)
	}
	rows, err := q.Query(`select id,transaction_id,action,before_json,after_json,recorded_at,expires_at,claims_digest
 from transaction_history order by transaction_id,id`)
	if err != nil {
		return err
	}
	defer rows.Close()
	var previous historyRow
	var last *Transaction
	var expected string
	for rows.Next() {
		var r historyRow
		if err = rows.Scan(&r.ID, &r.TransactionID, &r.Action, &r.BeforeJSON, &r.AfterJSON, &r.RecordedAt, &r.ExpiresAt, &r.ClaimsDigest); err != nil {
			return err
		}
		before, after, e := r.snapshots()
		if e != nil {
			return e
		}
		switch {
		case previous.TransactionID != r.TransactionID:
			if current[previous.TransactionID] != expected || r.Action == "restore" {
				return errs.Invalid()
			}
		case r.Action == "restore":
			if previous.Action != "delete" || !validHistoryTransition(last, after) || digest(last.Input) != digest(after.Input) ||
				!ptrIntEqual(last.SuspectOfID, after.SuspectOfID) {
				return errs.Invalid()
			}
		case before == nil || expected != fingerprint(*before):
			return errs.Invalid()
		}
		last, expected = before, ""
		if after != nil {
			last, expected = after, fingerprint(*after)
		}
		previous = r
	}
	if current[previous.TransactionID] != expected {
		return errs.Invalid()
	}
	return rows.Err()
}
