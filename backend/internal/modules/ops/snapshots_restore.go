package ops

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"

	"sky-ledger/internal/platform/db"
)

var snapshotPreservedTables = map[string]bool{
	"users":         true,
	"auth_sessions": true,
}

func verifySnapshotFile(ctx context.Context, path string) error {
	ro, err := db.OpenSQLiteReadOnly(path)
	if err != nil {
		return err
	}
	defer ro.Close()
	var check string
	if err := ro.RO.QueryRowContext(ctx, "PRAGMA integrity_check").Scan(&check); err != nil {
		return err
	}
	if strings.ToLower(strings.TrimSpace(check)) != "ok" {
		return errors.New("sqlite integrity check failed")
	}
	var count int
	if err := ro.RO.QueryRowContext(ctx, "select count(*) from sqlite_master where type='table' and name in ('accounts','transactions')").Scan(&count); err != nil || count < 2 {
		return errors.New("snapshot missing core tables")
	}
	return nil
}

func restoreFromSnapshotFile(ctx context.Context, d *db.DB, snapPath string) error {
	conn, err := d.RW.Conn(ctx)
	if err != nil {
		return err
	}
	defer conn.Close()
	if _, err := conn.ExecContext(ctx, "PRAGMA foreign_keys = OFF"); err != nil {
		return err
	}
	defer conn.ExecContext(context.Background(), "PRAGMA foreign_keys = ON")
	if _, err := conn.ExecContext(ctx, "ATTACH DATABASE ? AS snap", snapPath); err != nil {
		return err
	}
	defer conn.ExecContext(context.Background(), "DETACH DATABASE snap")

	tx, err := conn.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()

	mainTables, err := querySQLiteTables(ctx, tx, "main")
	if err != nil {
		return err
	}
	snapTables, err := querySQLiteTables(ctx, tx, "snap")
	if err != nil {
		return err
	}
	snapSet := make(map[string]bool, len(snapTables))
	for _, name := range snapTables {
		snapSet[name] = true
	}
	for _, table := range mainTables {
		if snapshotPreservedTables[table] {
			continue
		}
		quoted := quoteSQLiteIdent(table)
		if _, err := tx.ExecContext(ctx, "DELETE FROM main."+quoted); err != nil {
			return err
		}
		if !snapSet[table] {
			continue
		}
		cols, err := commonTableColumns(ctx, tx, table)
		if err != nil {
			return err
		}
		if len(cols) == 0 {
			continue
		}
		colList := strings.Join(cols, ",")
		stmt := fmt.Sprintf("INSERT INTO main.%s (%s) SELECT %s FROM snap.%s", quoted, colList, colList, quoted)
		if _, err := tx.ExecContext(ctx, stmt); err != nil {
			return err
		}
	}
	if err := syncSQLiteSequence(ctx, tx); err != nil {
		return err
	}
	return tx.Commit()
}

func querySQLiteTables(ctx context.Context, tx *sql.Tx, schema string) ([]string, error) {
	rows, err := tx.QueryContext(ctx, "SELECT name FROM "+schema+".sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var name string
		if err := rows.Scan(&name); err != nil {
			return nil, err
		}
		out = append(out, name)
	}
	return out, rows.Err()
}

func commonTableColumns(ctx context.Context, tx *sql.Tx, table string) ([]string, error) {
	readCols := func(schema string) ([]string, error) {
		rows, err := tx.QueryContext(ctx, fmt.Sprintf("PRAGMA %s.table_info(%s)", schema, quoteSQLiteIdent(table)))
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		var cols []string
		for rows.Next() {
			var cid int
			var name, ctype string
			var notnull, pk int
			var dflt sql.NullString
			if err := rows.Scan(&cid, &name, &ctype, &notnull, &dflt, &pk); err != nil {
				return nil, err
			}
			cols = append(cols, name)
		}
		return cols, rows.Err()
	}
	mainCols, err := readCols("main")
	if err != nil {
		return nil, err
	}
	snapCols, err := readCols("snap")
	if err != nil {
		return nil, err
	}
	snapSet := make(map[string]bool, len(snapCols))
	for _, c := range snapCols {
		snapSet[c] = true
	}
	var common []string
	for _, c := range mainCols {
		if snapSet[c] {
			common = append(common, quoteSQLiteIdent(c))
		}
	}
	return common, nil
}

func syncSQLiteSequence(ctx context.Context, tx *sql.Tx) error {
	var hasMain, hasSnap int
	_ = tx.QueryRowContext(ctx, "SELECT count(*) FROM main.sqlite_master WHERE type='table' AND name='sqlite_sequence'").Scan(&hasMain)
	_ = tx.QueryRowContext(ctx, "SELECT count(*) FROM snap.sqlite_master WHERE type='table' AND name='sqlite_sequence'").Scan(&hasSnap)
	if hasMain == 0 || hasSnap == 0 {
		return nil
	}
	if _, err := tx.ExecContext(ctx, "DELETE FROM main.sqlite_sequence WHERE name NOT IN ('users','auth_sessions')"); err != nil {
		return err
	}
	_, err := tx.ExecContext(ctx, "INSERT INTO main.sqlite_sequence(name, seq) SELECT name, seq FROM snap.sqlite_sequence WHERE name NOT IN ('users','auth_sessions')")
	return err
}

func quoteSQLiteIdent(name string) string {
	return `"` + strings.ReplaceAll(name, `"`, `""`) + `"`
}
