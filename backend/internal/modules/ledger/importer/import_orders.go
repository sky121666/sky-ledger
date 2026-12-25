package importer

import (
	"crypto/sha512"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

// Legacy keys contain either the original Transaction or {"dedup":"manual"}.
type orderMarker struct {
	ID         int64  `json:"id,omitempty"`
	Dedup      string `json:"dedup,omitempty"`
	BatchID    int64  `json:"batch_id,omitempty"`
	CreatedAt  string `json:"created_at,omitempty"`
	OriginalID int64  `json:"original_id,omitempty"`
	ManualID   int64  `json:"manual_id,omitempty"`
	Source     string `json:"external_source,omitempty"`
	Ref        string `json:"external_ref,omitempty"`
}

type orderState struct {
	OrderMarker
	LiveID    int64
	UpdatedAt string
}

func orderKey(source, order string) string {
	switch source {
	case "wechat":
		return "bill:wx:" + order
	case "alipay":
		return "bill:ali:" + order
	}
	return ""
}

// Keep merge claims separate from batch metadata and longer than any client
// idempotency key, even when the platform already has a short bill marker.
const MergeKeyPrefix = "bill:merged:"
const OrderKeyFilter = "(key like 'bill:wx:%' or key like 'bill:ali:%' or (key like '" + MergeKeyPrefix + "%' and length(key)>128))"
const mergeKeyPrefix = MergeKeyPrefix
const orderKeyFilter = OrderKeyFilter

func MergedOrderKey(source, order string) string {
	return mergedOrderKey(source, order)
}

func ReconciledKey(id int64) string {
	return reconciledKey(id)
}

type OrderMarker = orderMarker
type OrderState = orderState

func LookupOrder(q db.Query, source, order string) (OrderState, error) {
	return lookupOrder(q, source, order)
}

func ResolveExternalOrder(q db.Query, source, order string, includeHistory bool) (OrderState, error) {
	return resolveExternalOrder(q, source, order, includeHistory)
}

func RedirectMergedOrders(q db.Query, dup, orig Transaction) error {
	return redirectMergedOrders(q, dup, orig)
}

func mergedOrderKey(source, order string) string {
	raw, _ := json.Marshal([2]string{source, order})
	return fmt.Sprintf("%s%x", mergeKeyPrefix, sha512.Sum512(raw))
}

func reconciledKey(id int64) string { return "bill:reconciled:" + strconv.FormatInt(id, 10) }

func lookupOrder(q db.Query, source, order string) (orderState, error) {
	return resolveExternalOrder(q, source, order, true)
}

// Imports also need the original batch and edited/manual claims for recovery.
// Ordinary creates only deduplicate against live references and actual merges.
func resolveExternalOrder(q db.Query, source, order string, includeHistory bool) (orderState, error) {
	var s orderState
	if order == "" {
		return s, nil
	}
	err := q.QueryRow("select id,updated_at from transactions where external_source=? and external_ref=?", source, order).Scan(&s.LiveID, &s.UpdatedAt)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return s, err
	}
	if s.LiveID > 0 && !includeHistory {
		return s, nil
	}
	billKey, aliasKey := orderKey(source, order), mergedOrderKey(source, order)
	claims, err := db.Select[HistoryClaim](q, "select key,response from requests where key in (?,?) and key<>''", billKey, aliasKey)
	if err != nil {
		return s, err
	}
	var alias orderMarker
	for _, row := range claims {
		if row.Key == aliasKey {
			if json.Unmarshal([]byte(row.Response), &alias) != nil || alias.Source != source || alias.Ref != order ||
				alias.ID <= 0 || alias.OriginalID <= 0 || alias.CreatedAt == "" {
				return s, errs.Conflict("合并订单标记无效，未写入账单")
			}
		} else if json.Unmarshal([]byte(row.Response), &s.OrderMarker) != nil || s.ID <= 0 && s.Dedup != "manual" {
			return s, errs.Conflict("历史订单标记无效，未写入账单")
		}
	}
	if s.LiveID > 0 {
		return s, nil
	}
	// A dedicated merge claim can refer to the survivor's own number.
	// A plain bill marker needs independent evidence of a merge.
	targets := []orderMarker{alias}
	if includeHistory || s.redirected() {
		targets = append(targets, s.OrderMarker)
	} else if alias.ID == 0 && s.ID > 0 && s.CreatedAt != "" && s.Dedup == "" &&
		(s.BatchID > 0 || s.Source == source && s.Ref == order) {
		merged, err := s.legacyMergeTarget(q, source, order)
		if err != nil || !merged {
			return s, err
		}
		targets = append(targets, s.OrderMarker)
	}
	// A stale manual alias must not hide a later platform import. Verify each
	// target's creation stamp and skip untouched rows with a reused ID.
	for _, target := range targets {
		if target.ID <= 0 || target.CreatedAt == "" {
			continue
		}
		err = q.QueryRow("select id,updated_at from transactions where id=? and created_at=? and updated_at<>created_at", target.ID, target.CreatedAt).Scan(&s.LiveID, &s.UpdatedAt)
		if !errors.Is(err, sql.ErrNoRows) {
			return s, err
		}
	}
	return s, nil
}

func (m orderMarker) redirected() bool { return m.OriginalID > 0 && m.OriginalID != m.ID }

// Older merges redirected only the discarded order. Pair its merge event with
// the survivor's first subsequent event. Other edits can share the same second
// and concurrent writes can leave gaps between their history IDs.
func (m orderMarker) legacyMergeTarget(q db.Query, source, order string) (bool, error) {
	rows, err := q.Query(`select kept.before_json,dup.before_json from transaction_history kept
		join transaction_history dup on dup.recorded_at=kept.recorded_at and dup.id<kept.id
			and dup.id>coalesce((select max(prev.id) from transaction_history prev
				where prev.transaction_id=kept.transaction_id and prev.id<kept.id),0)
		where kept.transaction_id=? and kept.action='update' and dup.action='merge'`, m.ID)
	if err != nil {
		return false, err
	}
	defer rows.Close()
	for rows.Next() {
		var before, discarded []byte
		if err := rows.Scan(&before, &discarded); err != nil {
			return false, err
		}
		var kept orderMarker
		var dup Transaction
		if json.Unmarshal(before, &kept) == nil && kept.ID == m.ID && kept.CreatedAt == m.CreatedAt &&
			kept.Source == source && kept.Ref == order && json.Unmarshal(discarded, &dup) == nil &&
			dup.SuspectOfID != nil && *dup.SuspectOfID == m.ID {
			return true, nil
		}
	}
	return false, rows.Err()
}

func (s orderState) recoverable() bool { return s.LiveID == 0 && (s.ID > 0 || s.Dedup == "manual") }

func (p *importPlan) saveOrder(c *httpx.C, r *ImportBatchLine) error {
	if p.out.Source == "sky" || r.Status != "imported" && r.Status != "duplicate" {
		return nil
	}
	if r.OrderID == "" {
		return errs.Invalid()
	}
	q := c.Q
	m := orderMarker{ID: r.TransactionID, BatchID: p.out.BatchID}
	if r.TransactionID > 0 {
		m.CreatedAt = c.Stamp()
	}
	key := orderKey(p.out.Source, r.OrderID)
	if r.Status == "duplicate" {
		m.Dedup = "manual"
		if r.candidate.Source == "" {
			m.ManualID = r.candidate.ID
			if _, err := q.Exec("insert into requests(key,response) values(?,?)", reconciledKey(m.ManualID), reservation(key, p.out.BatchID)); err != nil {
				return err
			}
		}
	}
	raw, err := json.Marshal(m)
	if err != nil {
		return err
	}
	if r.prior.recoverable() {
		_, err = q.Exec("update requests set response=? where key=?", string(raw), key)
	} else {
		_, err = q.Exec("insert into requests(key,response) values(?,?)", key, string(raw))
	}
	return err
}

func reservation(key string, batchID int64) string {
	raw, _ := json.Marshal(map[string]any{"dedup": "reconciled", "order": key, "batch_id": batchID})
	return string(raw)
}

// Redirect previous claims and pin both numbers before an edit or rollback
// can change the survivor's reference.
func redirectMergedOrders(q db.Query, dup, orig Transaction) error {
	match := "json_extract(response,'$.id')=?"
	var id any = dup.ID
	if db.IsPostgres(q) {
		match = "response::json->>'id'=?"
		id = strconv.FormatInt(dup.ID, 10)
	}
	keys, err := db.Select[HistoryClaim](q, "select key,response from requests where "+orderKeyFilter+" and "+match, id)
	if err != nil {
		return err
	}
	for _, r := range keys {
		var m orderMarker
		if json.Unmarshal([]byte(r.Response), &m) != nil || m.ID != dup.ID || m.CreatedAt != dup.CreatedAt {
			continue
		}
		if m.OriginalID == 0 {
			m.OriginalID = dup.ID
		}
		m.ID, m.CreatedAt = orig.ID, orig.CreatedAt
		data, err := json.Marshal(m)
		if err != nil {
			return err
		}
		if _, err = q.Exec("update requests set response=? where key=?", string(data), r.Key); err != nil {
			return err
		}
	}
	if dup.ExternalRef != "" {
		if err := saveMergedAlias(q, dup, orig); err != nil {
			return err
		}
	}
	// A backfilled number has already been saved with the discarded ID.
	if orig.ExternalRef != "" && (orig.ExternalSource != dup.ExternalSource || orig.ExternalRef != dup.ExternalRef) {
		return saveMergedAlias(q, orig, orig)
	}
	return nil
}

func saveMergedAlias(q db.Query, from, to Transaction) error {
	aliasKey := mergedOrderKey(from.ExternalSource, from.ExternalRef)
	m := orderMarker{ID: to.ID, CreatedAt: to.CreatedAt, OriginalID: from.ID, Source: from.ExternalSource, Ref: from.ExternalRef}
	raw, err := json.Marshal(m)
	if err != nil {
		return err
	}
	_, err = q.Exec("insert into requests(key,response) values(?,?) on conflict(key) do update set response=excluded.response", aliasKey, string(raw))
	return err
}
