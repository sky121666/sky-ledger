package ledger

import (
	"sky-ledger/internal/modules/ledger/bank"
	"sky-ledger/internal/modules/ledger/files"
	"sky-ledger/internal/modules/ledger/importer"
	"sky-ledger/internal/modules/ledger/rules"
	"sky-ledger/internal/modules/ledger/sharing"
	"sky-ledger/internal/modules/ledger/splits"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/httpx"
)

type SplitItem = splits.SplitItem
type ImportBatchLine = importer.ImportBatchLine

func splitDeps() splits.Deps {
	return splits.Deps{
		Get:    get,
		Touch:  touchLedgerTransaction,
		Filter: filter,
		Select: Select,
		Order:  Order,
	}
}

func init() {
	addFeatureRoutes(func(a httpx.API) {
		bank.Register(a, bank.Deps{
			GetForUpdate:    getForUpdate,
			CreateWithDedup: CreateWithDedup,
			LockImport:      importer.LockImport,
		})
		files.Register(a, files.Deps{
			Get:          get,
			GetForUpdate: getForUpdate,
			Touch:        touchLedgerTransaction,
		})
		importer.Register(a, importer.Deps{
			Get:              get,
			GetForUpdate:     getForUpdate,
			Filter:           filter,
			Select:           Select,
			Order:            Order,
			CreateWithDedup:  CreateWithDedup,
			EraseWithHistory: eraseWithHistory,
			CheckDedup:       CheckDedup,
		})
		rules.Register(a, rules.Deps{
			LockBatch: func(q db.Query, ids []int64, versions map[int64]string) ([]Transaction, bool, error) {
				txs, conflicts, err := lockBatch(q, ids, versions)
				return txs, len(conflicts) > 0, err
			},
			GetForUpdate: getForUpdate,
			Persist:      persist,
		})
		sharing.Register(a, sharing.Deps{
			Get:              get,
			GetForUpdate:     getForUpdate,
			Touch:            touchLedgerTransaction,
			CreateWithDedup:  CreateWithDedup,
			EraseWithHistory: eraseWithHistory,
			Order:            Order,
		})
		splits.Register(a, splitDeps())
	})
	addLedgerChangeGuard(bank.GuardLink)
	addLedgerChangeGuard(files.GuardDelete)
	addLedgerChangeGuard(sharing.Guard)
	addLedgerChangeGuard(splits.Guard)
	addLedgerCreateHook(rules.AssignCategory)
	addLedgerWriteHook(sharing.CheckRoom)
	addLedgerWriteHook(splits.WriteHook)
}

// SaveSplits attaches categories to a transaction created by the caller in
// this same write transaction. Never replace a user's existing allocation.
func SaveSplits(c *httpx.C, transactionID int64, baseUpdatedAt string, items []SplitItem) (Transaction, error) {
	return splits.Save(c, splitDeps(), transactionID, baseUpdatedAt, items)
}

// ValidateBankBackup verifies immutable audit snapshots and active bank claims.
func ValidateBankBackup(q db.Query) error {
	return bank.ValidateBackup(q)
}

// ValidateFilesBackup checks the same payload and quota rules as the live API.
func ValidateFilesBackup(q db.Query) error {
	return files.ValidateBackup(q)
}

// ValidateRulesBackup also checks disabled rules before accepting an archive.
func ValidateRulesBackup(q db.Query) error {
	return rules.ValidateBackup(q)
}

// ValidateSharingBackup runs after transactions and all extension tables were restored.
func ValidateSharingBackup(q db.Query) error {
	return sharing.ValidateBackup(q, get)
}

// ValidateSplitsBackup checks the restored rows without SUM(bigint) overflow
// on malformed archives. Read one transaction at a time, in category order.
func ValidateSplitsBackup(q db.Query) error {
	return splits.ValidateBackup(q)
}
