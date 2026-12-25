package bank

import (
	"encoding/json"
	"fmt"

	"sky-ledger/internal/modules/ledger/model"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

const bankSummarySQL = "id,account_id,account_name,start_on,end_on,closing_cents,ledger_cents,difference_cents,imported,created_at"

func bankReports(c *httpx.C) (any, error) {
	p, err := c.Page(12)
	if err != nil {
		return nil, err
	}
	filter := ""
	args := []any{}
	if raw := c.Query("account_id"); raw != "" {
		id, e := httpx.Positive(raw)
		if e != nil {
			return nil, e
		}
		filter = " where account_id=?"
		args = append(args, id)
	}
	if err = c.Q.QueryRow("select count(*) from bank_reports"+filter, args...).Scan(&p.Total); err != nil {
		return nil, err
	}
	items, err := db.Select[bankSummary](c.Q, "select "+bankSummarySQL+" from bank_reports"+filter+" order by id desc limit ? offset ?", append(args, p.Size, p.Offset())...)
	return struct {
		httpx.Page
		Items []bankSummary `json:"items"`
	}{p, items}, err
}

func bankDetail(c *httpx.C) (any, error) {
	var raw string
	if err := c.Q.QueryRow("select details from bank_reports where id=?", c.ID).Scan(&raw); err != nil {
		return nil, err
	}
	var r bankReport
	if json.Unmarshal([]byte(raw), &r) != nil {
		return nil, errs.Invalid()
	}
	rows, err := c.Q.Query("select transaction_id,released_at from bank_links where report_id=? and released_at<>''", c.ID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	released := map[int64]string{}
	for rows.Next() {
		var id int64
		var stamp string
		if err = rows.Scan(&id, &stamp); err != nil {
			return nil, err
		}
		released[id] = stamp
	}
	for i := range r.Lines {
		r.Lines[i].ReleasedAt = released[r.Lines[i].TransactionID]
	}
	r.ID = c.ID
	return r, rows.Err()
}

func (r *bankReport) save(c *httpx.C) error {
	r.Created = c.Stamp()
	raw, err := json.Marshal(r)
	if err != nil {
		return err
	}
	r.ID, err = db.Insert(c.Q, `insert into bank_reports(account_id,account_name,start_on,end_on,closing_cents,ledger_cents,difference_cents,imported,created_at,details)
	values(?,?,?,?,?,?,?,?,?,?)`, r.AccountID, r.Name, r.Start, r.End, r.Closing, r.Ledger, r.Difference, r.Imported, r.Created, string(raw))
	if err != nil {
		return err
	}
	for _, ln := range r.Lines {
		if ln.Action != "create" && ln.Action != "link" {
			continue
		}
		if _, err = c.Q.Exec("insert into bank_links(report_id,account_id,row_key,transaction_id) values(?,?,?,?)", r.ID, r.AccountID, ln.key, ln.TransactionID); err != nil {
			return err
		}
	}
	return nil
}

func LinkBlockReason(report int64) string {
	if report == 0 {
		return ""
	}
	return fmt.Sprintf("此流水已对账，请先到银行对账记录 #%d 解除关联", report)
}

func GuardLink(c *httpx.C, old model.Transaction, next *model.Input) error {
	if next != nil && old.AmountCents == next.AmountCents && old.AccountID == next.AccountID &&
		model.PtrIntEqual(old.ToAccountID, next.ToAccountID) && old.Type == next.Type && old.OccurredOn == next.OccurredOn &&
		next.ExternalRef == old.ExternalRef && next.ExternalSource == old.ExternalSource {
		return nil
	}
	var report int64
	if err := c.Q.QueryRow("select coalesce(min(report_id),0) from bank_links where transaction_id=? and released_at=''", old.ID).Scan(&report); err != nil {
		return err
	}
	if reason := LinkBlockReason(report); reason != "" {
		return errs.Conflict(reason)
	}
	return nil
}

func (h handler) bankUnlink(c *httpx.C) (any, error) {
	b, err := httpx.Bind[struct {
		ID int64 `json:"transaction_id"`
	}](c)
	if err != nil || b.ID <= 0 {
		return nil, errs.Invalid()
	}
	if _, err = h.d.GetForUpdate(c.Q, b.ID); err != nil {
		return nil, err
	}
	result, err := c.Q.Exec("update bank_links set released_at=? where report_id=? and transaction_id=? and released_at=''", c.Stamp(), c.ID, b.ID)
	if err != nil {
		return nil, err
	}
	if n, err := result.RowsAffected(); err != nil || n != 1 {
		return nil, errs.Conflict("对账关联已变化，请刷新记录")
	}
	return bankDetail(c)
}
