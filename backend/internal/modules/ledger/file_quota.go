package ledger

import (
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
)

const (
	fileSizeLimit  = 8 << 20
	fileCountLimit = 8
	fileBookLimit  = 48 << 20
	fileBookCount  = 1000
)

func fileQuota(q db.Query, txID int64, size int) error {
	// SQLite writers already serialize. Serialize PostgreSQL uploads across
	// different parent rows in this book before checking the shared budget.
	if db.IsPostgres(q) {
		if _, err := q.Exec("lock table transaction_files in share row exclusive mode"); err != nil {
			return err
		}
	}
	var count, perTx, used int
	if err := q.QueryRow("select count(*),count(*) filter(where transaction_id=?),coalesce(sum(size_bytes),0) from transaction_files", txID).Scan(&count, &perTx, &used); err != nil {
		return err
	}
	if perTx >= fileCountLimit {
		return errs.Conflict("每笔交易最多保留 8 个附件")
	}
	if count >= fileBookCount || used+size > fileBookLimit {
		return errs.Conflict("账本附件超出限额，请先清理附件")
	}
	return nil
}
