package importer

import (
	"sky-ledger/internal/modules/ledger/model"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/httpx"
)

type (
	Tags         = model.Tags
	Input        = model.Input
	Transaction  = model.Transaction
	HistoryClaim = model.HistoryClaim
)

type csvRequest struct {
	CSVContent           string           `json:"csv_content"`
	DefaultAccountID     int64            `json:"default_account_id"`
	AutoMatchAccount     *bool            `json:"auto_match_account"`
	SkipManualDuplicates *bool            `json:"skip_manual_duplicates"`
	DryRun               bool             `json:"dry_run"`
	ForceRowKeys         []string         `json:"force_row_keys"`
	CategoryOverrides    map[string]int64 `json:"category_overrides"`
}

type Deps struct {
	Get              func(db.Query, int64) (Transaction, error)
	GetForUpdate     func(db.Query, int64) (Transaction, error)
	Filter           func(*httpx.C) (string, []any, error)
	Select           string
	Order            string
	CreateWithDedup  func(*httpx.C, Input, string) (Transaction, bool, error)
	EraseWithHistory func(*httpx.C, []Transaction, string) error
	CheckDedup       func(db.Query, Input, string) (Transaction, bool, error)
}

type handler struct {
	d Deps
}

func Register(a httpx.API, d Deps) {
	h := handler{d: d}
	a.Route("GET", "/transactions/export/csv", h.exportCSV)
	a.WithLimit(16<<20).SnapshotWhen(importPreview).Route("POST", "/transactions/import/csv", h.importCSV)
	h.registerImportRoutes(a)
}

func LockImport(q db.Query, dry bool) error {
	return lockImport(q, dry)
}
