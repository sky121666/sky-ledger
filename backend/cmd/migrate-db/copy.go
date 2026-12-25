package main

import (
	"fmt"
	"slices"
	"strings"

	"sky-ledger/internal/platform/db"
)

func copyStore(tx *db.Tx, src db.Query, report migrationReport) error {
	if db.IsPostgres(tx) {
		// Hold off concurrent writers between checking emptiness and verification.
		if _, err := tx.Exec("LOCK TABLE " + strings.Join(db.AllTables, ",") + " IN SHARE ROW EXCLUSIVE MODE"); err != nil {
			return err
		}
		if err := ensureTargetEmpty(tx); err != nil {
			return err
		}
	}
	for _, table := range db.AllTables {
		if report.Counts[table] == 0 {
			continue
		}
		copied, err := copyTable(tx, src, table)
		if err != nil {
			return fmt.Errorf("copy %s: %w", table, err)
		}
		if copied != report.Counts[table] {
			return fmt.Errorf("copy count mismatch for %s: copied=%d source=%d", table, copied, report.Counts[table])
		}
	}
	for _, table := range db.AllTables {
		dstCount, err := tableCount(tx, table)
		if err != nil {
			return fmt.Errorf("verify count %s: %w", table, err)
		}
		if dstCount != report.Counts[table] {
			return fmt.Errorf("post-copy count mismatch for %s: dst=%d src=%d", table, dstCount, report.Counts[table])
		}
	}
	if err := checkBalances(tx); err != nil {
		return fmt.Errorf("target integrity check failed: %w", err)
	}
	dstBal, dstTx, dstLog, err := sumTotals(tx)
	if err != nil {
		return err
	}
	if dstBal != report.SourceBalances || dstTx != report.SourceTxTotal || dstLog != report.SourceLogDeltas {
		return fmt.Errorf("post-copy totals mismatch: dst=(%d,%d,%d) src=(%d,%d,%d)",
			dstBal, dstTx, dstLog, report.SourceBalances, report.SourceTxTotal, report.SourceLogDeltas)
	}
	type sequence struct {
		Name string `json:"name"`
		Seq  int64  `json:"seq"`
	}
	rows, err := db.Select[sequence](src, "select name,seq from sqlite_sequence")
	if err != nil {
		return err
	}
	floors := make(map[string]int64, len(rows))
	for _, row := range rows {
		floors[row.Name] = row.Seq
	}
	if err := db.ResetImportedSequences(tx, floors); err != nil {
		return err
	}
	if err := db.RotateImportRevision(tx); err != nil {
		return err
	}
	return db.RotateSyncEpoch(tx)
}

func copyTable(tx *db.Tx, src db.Query, table string) (int64, error) {
	rows, err := src.Query("select * from " + table)
	if err != nil {
		return 0, err
	}
	defer rows.Close()
	cols, err := rows.Columns()
	if err != nil {
		return 0, err
	}
	// A suspect or refund can reference a later row, even another suspect
	// referencing this one. Attach those links after all rows have been copied.
	var links []int
	id := slices.Index(cols, "id")
	quoted := make([]string, len(cols))
	values := make([]any, len(cols))
	dest := make([]any, len(cols))
	for i, col := range cols {
		if table == "transactions" && (col == "suspect_of_id" || col == "refund_of_id") {
			links = append(links, i)
		}
		quoted[i] = `"` + strings.ReplaceAll(col, `"`, `""`) + `"`
		dest[i] = &values[i]
	}
	if len(links) != 0 && id < 0 {
		return 0, fmt.Errorf("missing transaction id")
	}
	stmt := fmt.Sprintf("insert into %s(%s) values(?%s)", table, strings.Join(quoted, ","), strings.Repeat(",?", len(cols)-1))
	type link struct {
		column      string
		row, target any
	}
	var pending []link
	var count int64
	for rows.Next() {
		if err := rows.Scan(dest...); err != nil {
			return 0, err
		}
		for _, i := range links {
			if values[i] != nil {
				pending = append(pending, link{cols[i], values[id], values[i]})
				values[i] = nil
			}
		}
		if _, err := tx.Exec(stmt, values...); err != nil {
			return 0, err
		}
		count++
	}
	if err := rows.Err(); err != nil {
		return 0, err
	}
	for _, l := range pending {
		if _, err := tx.Exec("update transactions set "+l.column+"=? where id=?", l.target, l.row); err != nil {
			return 0, err
		}
	}
	return count, nil
}
