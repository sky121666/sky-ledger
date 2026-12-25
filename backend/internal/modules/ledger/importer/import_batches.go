package importer

import (
	"encoding/json"
	"fmt"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

const importBatches = "/transactions/import/batches"

func (h handler) registerImportRoutes(a httpx.API) {
	a.Route("GET", importBatches, listImports)
	a.Route("GET", importBatches+"/:id", h.getImport)
	a.Route("POST", importBatches+"/:id/undo", h.undoImport)
	a.SnapshotWhen(importPreview).Route("POST", importBatches+"/:id/restore", h.restoreImport)
}

type importBatch struct {
	ID         int64  `json:"id"`
	Source     string `json:"source"`
	CreatedAt  string `json:"created_at"`
	Imported   int    `json:"imported"`
	Skipped    int    `json:"skipped"`
	Duplicated int    `json:"duplicated"`
	Undone     int    `json:"undone"`
	Details    string `json:"-" db:"details"`
	lines      []ImportBatchLine
	revision   string
	bankLinks  map[int64]undoBankState
}

type batchLine struct {
	BillPreviewRow
	CanUndo       bool   `json:"can_undo"`
	CanRestore    bool   `json:"can_restore"`
	CurrentReason string `json:"current_reason"`
}

func (p *importPlan) saveBatch(c *httpx.C) error {
	raw, err := json.Marshal(p.lines)
	if err != nil {
		return err
	}
	p.out.BatchID, err = db.Insert(c.Q, `insert into import_batches(source,created_at,imported,skipped,duplicated,details)
 values(?,?,?,?,?,?)`, p.out.Source, c.Stamp(), p.out.Imported, p.out.Skipped, p.out.Duplicated, string(raw))
	if err != nil {
		return err
	}
	if p.out.Source == "sky" {
		return saveSkyReceipts(c.Q, p.lines)
	}
	// Release all corrected claims before saving a replacement, in file order.
	for _, r := range p.lines {
		if r.Status != "imported" || r.prior.ManualID == 0 {
			continue
		}
		prev := reservation(orderKey(p.out.Source, r.OrderID), r.prior.BatchID)
		if _, err = c.Q.Exec("delete from requests where key=? and response=?", reconciledKey(r.prior.ManualID), prev); err != nil {
			return err
		}
	}
	for i := range p.lines {
		if err = p.saveOrder(c, &p.lines[i]); err != nil {
			return err
		}
	}
	return nil
}

func listImports(c *httpx.C) (any, error) {
	page, err := c.Page(30)
	if err != nil {
		return nil, err
	}
	if err = c.Q.QueryRow("select count(*) from import_batches").Scan(&page.Total); err != nil {
		return nil, err
	}
	rows, err := db.Select[importBatch](c.Q, `select id,source,created_at,imported,skipped,duplicated,undone
 from import_batches order by id desc limit ? offset ?`, page.Size, page.Offset())
	return struct {
		httpx.Page
		Items []importBatch `json:"items"`
	}{page, rows}, err
}

func loadImport(c *httpx.C) (importBatch, error) {
	b, err := db.One[importBatch](c.Q, "select * from import_batches where id=?", c.ID)
	if err != nil {
		return b, err
	}
	if b.revision, err = db.ImportRevision(c.Q); err != nil {
		return b, err
	}
	if json.Unmarshal([]byte(b.Details), &b.lines) != nil || b.lines == nil {
		return b, errs.Conflict("无法读取导入批次明细")
	}
	return b, nil
}

func (b *importBatch) canRestore(q db.Query, r *ImportBatchLine) (bool, error) {
	if b.Source == "sky" || r.OrderID == "" || !httpx.In(r.Status, "imported duplicate recoverable") {
		return false, nil
	}
	s, err := lookupOrder(q, b.Source, r.OrderID)
	if err != nil || !s.recoverable() {
		return false, err
	}
	switch r.Status {
	case "imported":
		return s.BatchID == b.ID && (s.ID == r.TransactionID || s.OriginalID == r.TransactionID), nil
	case "duplicate":
		return s.BatchID == b.ID && s.Dedup == "manual", nil
	default:
		return s.BatchID == r.OriginalBatchID, nil
	}
}

func (h handler) getImport(c *httpx.C) (any, error) {
	b, err := loadImport(c)
	if err != nil {
		return nil, err
	}
	txs, blocked, err := b.undoCandidates(c.Q, h.d.Get)
	if err != nil {
		return nil, err
	}
	rows := make([]batchLine, len(b.lines))
	for i, r := range b.lines {
		row := batchLine{BillPreviewRow: r.BillPreviewRow, CurrentReason: r.Reason}
		if r.Status == "imported" {
			row.CurrentReason = blocked[r.TransactionID]
			row.CanUndo = row.CurrentReason == ""
		}
		if !row.CanUndo {
			row.CanRestore, err = b.canRestore(c.Q, &r)
			if err != nil {
				return nil, err
			}
			if !row.CanRestore && (r.Status == "duplicate" || r.Status == "recoverable") && r.OrderID != "" {
				row.CurrentReason = "订单已处理，不可重复恢复"
			}
		}
		rows[i] = row
	}
	return struct {
		importBatch
		Rows      []batchLine `json:"preview_rows"`
		UndoToken string      `json:"undo_token"`
	}{b, rows, b.undoToken(c.BookID, txs, blocked)}, nil
}

type restoreRequest struct {
	RowKey    string  `json:"row_key"`
	AccountID *int64  `json:"account_id"`
	DryRun    bool    `json:"dry_run"`
	Token     *string `json:"preview_token"`
}

func (h handler) restoreImport(c *httpx.C) (any, error) {
	req, err := httpx.Bind[restoreRequest](c)
	if err != nil {
		return nil, err
	}
	if req.RowKey == "" || req.AccountID != nil && *req.AccountID <= 0 {
		return nil, errs.Invalid()
	}
	if err = lockImport(c.Q, req.DryRun); err != nil {
		return nil, err
	}
	b, err := loadImport(c)
	if err != nil {
		return nil, err
	}
	for _, line := range b.lines {
		if line.RowKey != req.RowKey {
			continue
		}
		ok, err := b.canRestore(c.Q, &line)
		if err != nil {
			return nil, err
		}
		if !ok {
			return nil, errs.Conflict("该订单已入账或不支持恢复，请刷新批次")
		}
		id := line.AccountID
		if req.AccountID != nil {
			id = *req.AccountID
		}
		choice := importRequest{
			csvRequest:   csvRequest{CSVContent: fmt.Sprintf("restore:%d", b.ID), DryRun: req.DryRun, DefaultAccountID: id},
			PreviewToken: req.Token, RestoreRowKeys: []string{line.RowKey}, AccountOverrides: map[string]int64{line.RowKey: id},
		}
		p, err := newImportPlan(c.Q, choice, b.Source, h.d)
		if err != nil {
			return nil, err
		}
		line.Status, line.Reason, line.TransactionID, line.Fingerprint, line.Undone = "", "", 0, "", false
		line.CategoryName = categoryName(p.cats, line.CategoryID)
		if line.CategoryName == "" {
			line.CategoryID = nil
		}
		p.lines = append(p.lines, line)
		return p.routeBills(c)
	}
	return nil, errs.NotFound("该批次没有此行")
}
