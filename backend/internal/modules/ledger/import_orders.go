package ledger

import (
	"database/sql"
	"encoding/json"
	"errors"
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
}

type orderState struct {
	orderMarker
	LiveID    int64
	UpdatedAt string
}

func orderKey(source, order string) string {
	if source == "wechat" {
		return "bill:wx:" + order
	}
	return "bill:ali:" + order
}

func reconciledKey(id int64) string { return "bill:reconciled:" + strconv.FormatInt(id, 10) }

func lookupOrder(q db.Query, source, order string) (orderState, error) {
	var s orderState
	if order == "" {
		return s, nil
	}
	var raw string
	err := q.QueryRow("select response from requests where key=?", orderKey(source, order)).Scan(&raw)
	if err == nil {
		if json.Unmarshal([]byte(raw), &s.orderMarker) != nil || s.ID <= 0 && s.Dedup != "manual" {
			return s, errs.Conflict("历史订单标记无效，未写入账单")
		}
	} else if !errors.Is(err, sql.ErrNoRows) {
		return s, err
	}
	// A live external reference always wins, even after a merge, an edit to
	// the original transaction or an import through a different entry point.
	err = q.QueryRow(`select id,updated_at from transactions where external_source=? and external_ref=?`, source, order).Scan(&s.LiveID, &s.UpdatedAt)
	if errors.Is(err, sql.ErrNoRows) && s.ID > 0 && s.CreatedAt != "" {
		err = q.QueryRow("select id,updated_at from transactions where id=? and created_at=? and updated_at<>created_at", s.ID, s.CreatedAt).Scan(&s.LiveID, &s.UpdatedAt)
	}
	if errors.Is(err, sql.ErrNoRows) {
		err = nil
	}
	return s, err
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

// An original with its own external reference cannot also hold the duplicate's
// reference. Redirect every alias, including those from previous merges.
func redirectMergedOrders(q db.Query, dup, orig Transaction) error {
	match := "json_extract(response,'$.id')=?"
	var id any = dup.ID
	if db.IsPostgres(q) {
		match = "response::json->>'id'=?"
		id = strconv.FormatInt(dup.ID, 10)
	}
	type record struct {
		Key      string `json:"key"`
		Response string `json:"response"`
	}
	keys, err := db.Select[record](q, "select key,response from requests where (key like 'bill:wx:%' or key like 'bill:ali:%') and "+match, id)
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
	return nil
}
