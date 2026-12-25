package importer

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"slices"
	"strings"

	"sky-ledger/internal/modules/ledger/rules"
	"sky-ledger/internal/platform/confirmation"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
	"sky-ledger/internal/platform/money"
)

type importRequest struct {
	csvRequest
	AccountOverrides map[string]int64 `json:"account_overrides,omitempty"`
	RestoreRowKeys   []string         `json:"restore_row_keys,omitempty"`
	PreviewToken     *string          `json:"preview_token,omitempty"`
}

// ImportBatchLine is the durable snapshot shared with backup validation.
type ImportBatchLine struct {
	BillPreviewRow
	OrderID     string `json:"order_id,omitempty"`
	Fingerprint string `json:"fingerprint,omitempty"`
	Undone      bool   `json:"undone,omitempty"`
	SkyMatchID  int64  `json:"sky_match_id,omitempty"`

	skyKey                string
	skyPrevious           []skyReceipt
	skySourceParent       string
	skySourceContent      string
	created               Transaction
	candidate             *manualCandidate
	prior                 orderState
	merchant, description string
}

type importResult struct {
	DryRun     bool               `json:"dry_run"`
	Source     string             `json:"source"`
	Ready      int                `json:"ready_count"`
	Imported   int                `json:"imported"`
	Skipped    int                `json:"skipped"`
	Duplicated int                `json:"duplicated"`
	Unresolved int                `json:"unresolved_count"`
	Matched    int                `json:"matched_accounts"`
	Breakdown  []AccountRouteStat `json:"account_breakdown"`
	Conflicts  []BillConflict     `json:"conflicts"`
	Rows       []BillPreviewRow   `json:"preview_rows"`
	Errors     []string           `json:"errors"`
	Token      string             `json:"preview_token,omitempty"`
	BatchID    int64              `json:"batch_id,omitempty"`
}

type importPlan struct {
	d           Deps
	lastBatchID int64
	revision    string
	req         importRequest
	out         importResult
	lines       []ImportBatchLine
	cats        []catChoice
	accounts    []billAcc
	byID        map[int64]billAcc
}

func stalePreview() error {
	return errs.Conflict("账单或匹配结果已变化，请重新预检并确认")
}

// Decode only the isolation selector. The handler validates the full request.
func importPreview(raw []byte) bool {
	var req struct {
		DryRun bool `json:"dry_run"`
	}
	return json.Unmarshal(raw, &req) == nil && req.DryRun
}

// SQLite takes an immediate write transaction. On PostgreSQL serialize imports
// with a short bounded lock_timeout instead of NOWAIT so PostgreSQL cancels
// background autovacuum/autoanalyze rather than raising a spurious 409, while
// still rejecting truly contended writes cleanly.
func lockImport(q db.Query, dry bool) error {
	if dry || !db.IsPostgres(q) {
		return nil
	}
	// Each book has its own import_batches relation. Its OID is unique inside
	// this database, and two-int keys are separate from singleton bigint locks.
	if _, err := q.Exec("select pg_advisory_xact_lock(1, 'import_batches'::regclass::oid::int)"); err != nil {
		return err
	}
	var curTimeout string
	_ = q.QueryRow("show lock_timeout").Scan(&curTimeout)
	adjusted := curTimeout == "" || curTimeout == "0" || curTimeout == "0ms"
	if _, err := q.Exec("savepoint lock_import_tables"); err != nil {
		return err
	}
	if adjusted {
		if _, err := q.Exec("set local lock_timeout = '1500ms'"); err != nil {
			_, _ = q.Exec("rollback to savepoint lock_import_tables")
			_, _ = q.Exec("release savepoint lock_import_tables")
			return err
		}
	}
	if _, err := q.Exec("lock table transactions, accounts, categories, requests, import_batches, duplicate_ignore_rules, category_rules in exclusive mode"); err != nil {
		_, _ = q.Exec("rollback to savepoint lock_import_tables")
		_, _ = q.Exec("release savepoint lock_import_tables")
		return errs.Conflict("账本正在更新，请重新预检并确认")
	}
	if adjusted {
		if _, err := q.Exec("set local lock_timeout = '0'"); err != nil {
			_, _ = q.Exec("rollback to savepoint lock_import_tables")
			_, _ = q.Exec("release savepoint lock_import_tables")
			return err
		}
	}
	_, err := q.Exec("release savepoint lock_import_tables")
	return err
}

func newImportPlan(q db.Query, req importRequest, source string, d Deps) (*importPlan, error) {
	if !req.DryRun && (req.PreviewToken != nil && *req.PreviewToken == "" || req.PreviewToken == nil && (req.AccountOverrides != nil || req.RestoreRowKeys != nil)) {
		return nil, stalePreview()
	}
	cats, err := db.Select[catChoice](q, "select id,name,type from categories order by sort_order,id")
	if err != nil {
		return nil, err
	}
	accs, err := loadBillAccounts(q)
	if err != nil {
		return nil, err
	}
	p := &importPlan{d: d, req: req, cats: cats, accounts: accs, byID: map[int64]billAcc{}, lines: []ImportBatchLine{},
		out: importResult{Source: source, DryRun: req.DryRun, Conflicts: []BillConflict{}, Rows: []BillPreviewRow{}, Errors: []string{}}}
	if p.revision, err = db.ImportRevision(q); err != nil {
		return nil, err
	}
	if err = q.QueryRow("select coalesce(max(id),0) from import_batches").Scan(&p.lastBatchID); err != nil {
		return nil, err
	}
	for _, a := range accs {
		p.byID[a.ID] = a
	}
	return p, nil
}

func (p *importPlan) summarize() error {
	stats := map[int64]*AccountRouteStat{}
	for i := range p.lines {
		r := &p.lines[i]
		p.out.Rows = append(p.out.Rows, r.BillPreviewRow)
		switch r.Status {
		case "ready":
			p.out.Ready++
			st := stats[r.AccountID]
			if st == nil {
				st = &AccountRouteStat{AccountID: r.AccountID, AccountName: r.AccountName}
				stats[r.AccountID] = st
			}
			total, err := money.Add(st.AmountCents, r.AmountCents)
			if err != nil {
				return err
			}
			st.Count++
			st.AmountCents = total
			if r.Type == "expense" {
				st.ExpenseCents += r.AmountCents
			}
			if r.Type == "income" {
				st.IncomeCents += r.AmountCents
			}
		case "account_required":
			p.out.Unresolved++
		default:
			p.out.Skipped++
			if r.Status == "invalid" {
				p.out.Errors = append(p.out.Errors, fmt.Sprintf("无效行 %d（%s）", r.LineNo, r.Reason))
			} else if r.Status != "skipped" {
				p.out.Duplicated++
			}
		}
	}
	p.out.Breakdown = sortedRouteStats(stats)
	return nil
}

func digest(v any) string {
	// Inputs here contain only typed JSON primitives, slices and maps.
	raw, _ := json.Marshal(v)
	sum := sha256.Sum256(raw)
	return hex.EncodeToString(sum[:])
}

func fingerprint(t Transaction) string {
	return digest([]any{t.ID, t.Input, t.CreatedAt, t.UpdatedAt, t.SuspectOfID})
}

func (p *importPlan) previewToken(bookID string) string {
	req := p.req
	req.DryRun, req.PreviewToken = false, nil
	req.CSVContent = digest(req.CSVContent)
	slices.Sort(req.ForceRowKeys)
	slices.Sort(req.RestoreRowKeys)
	h := confirmation.New(bookID, "import")
	enc := json.NewEncoder(h)
	// Include the current store generation even for main. IDs and account
	// balances alone can rewind after restoring a pre-import backup.
	_ = enc.Encode(p.revision)
	_ = enc.Encode(req)
	_ = enc.Encode(p.lastBatchID)
	_ = enc.Encode(p.out.Source)
	_ = enc.Encode(p.out.Conflicts)
	for i := range p.lines {
		r := &p.lines[i]
		_ = enc.Encode(r.BillPreviewRow)
		_ = enc.Encode(r.prior)
		_ = enc.Encode(r.candidate)
		_ = enc.Encode(p.byID[r.AccountID])
	}
	return h.Token()
}

func (p *importPlan) finish(c *httpx.C) (any, error) {
	if err := p.summarize(); err != nil {
		return nil, err
	}
	if p.req.DryRun {
		p.out.Token = p.previewToken(c.BookID)
		return p.out, nil
	}
	if p.req.PreviewToken != nil && *p.req.PreviewToken != p.previewToken(c.BookID) {
		return nil, stalePreview()
	}
	if p.out.Unresolved > 0 {
		return nil, errs.Conflict("请为待确认的账单行指定账户后重新预检")
	}
	if p.out.Source != "sky" {
		// Categories were resolved using the original columns. Never match a
		// second time against a truncated or joined remark during insertion.
		rules.DisableForRequest(c)
	}
	for i := range p.lines {
		line := &p.lines[i]
		if line.Status != "ready" {
			continue
		}
		tx := line.created
		if p.out.Source != "sky" {
			var err error
			var exists bool
			tx, exists, err = p.d.CreateWithDedup(c, line.billInput(p.out.Source, p.req), "")
			if err != nil {
				return nil, err
			}
			if exists {
				return nil, stalePreview()
			}
		}
		line.Status = "imported"
		line.TransactionID = tx.ID
		line.Fingerprint = fingerprint(tx)
		p.out.Rows[i] = line.BillPreviewRow
		p.out.Imported++
	}
	if err := p.saveBatch(c); err != nil {
		return nil, err
	}
	return p.out, nil
}

func keySet(keys []string) map[string]bool {
	out := map[string]bool{}
	for _, k := range keys {
		out[strings.TrimSpace(k)] = true
	}
	return out
}
