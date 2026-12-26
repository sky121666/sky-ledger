package ops

import (
	"slices"
	"strings"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

// SQLite writers already run with BEGIN IMMEDIATE. Serialize Postgres writers
// across both the base tables and any extensions before checking or replacing.
// Use a short bounded lock_timeout instead of NOWAIT so PostgreSQL cancels
// background autovacuum/autoanalyze rather than raising a spurious 409.
func lockBusiness(q db.Query) error {
	if !db.IsPostgres(q) {
		return nil
	}
	names := slices.Concat(tables, db.BusinessTablesV8(), []string{"duplicate_ignore_rules", "sync_operations", "inventory_images", "notification_channels", "notification_jobs"})
	var curTimeout string
	_ = q.QueryRow("show lock_timeout").Scan(&curTimeout)
	adjusted := curTimeout == "" || curTimeout == "0" || curTimeout == "0ms"
	if _, err := q.Exec("savepoint lock_business_tables"); err != nil {
		return err
	}
	if adjusted {
		if _, err := q.Exec("set local lock_timeout = '1500ms'"); err != nil {
			_, _ = q.Exec("rollback to savepoint lock_business_tables")
			_, _ = q.Exec("release savepoint lock_business_tables")
			return err
		}
	}
	if _, err := q.Exec("lock table " + strings.Join(names, ",") + " in share row exclusive mode"); err != nil {
		_, _ = q.Exec("rollback to savepoint lock_business_tables")
		_, _ = q.Exec("release savepoint lock_business_tables")
		return errs.Conflict("账本正在更新，请稍后重试")
	}
	if adjusted {
		if _, err := q.Exec("set local lock_timeout = '0'"); err != nil {
			_, _ = q.Exec("rollback to savepoint lock_business_tables")
			_, _ = q.Exec("release savepoint lock_business_tables")
			return err
		}
	}
	_, err := q.Exec("release savepoint lock_business_tables")
	return err
}

func validateArchive(b backup) error {
	if b.Format != format || b.SchemaVersion != 1 || len(b.Data["preferences"]) != 1 {
		return errs.Invalid()
	}
	extensions := db.BusinessTablesV8()
	// Old V1 documents may predate CSV batch history and all V8 extensions.
	// Missing optional tables replace local state with an empty set. Explicit
	// null is a malformed backup, not an instruction to erase existing state.
	for _, t := range append(extensions, "import_batches") {
		if _, ok := b.Data[t]; !ok {
			b.Data[t] = []httpx.Patch{}
		}
	}
	allowed := slices.Concat(tables, extensions)
	if len(b.Data) != len(allowed) {
		return errs.Invalid()
	}
	for _, t := range allowed {
		if b.Data[t] == nil {
			return errs.Invalid()
		}
		for _, row := range b.Data[t] {
			if row == nil {
				return errs.Invalid()
			}
		}
	}
	// Provider keys are never insertable columns. Accept the explicit empty
	// placeholder like an omitted key, then restore only from local state.
	for _, row := range b.Data["providers"] {
		if key, ok := row["api_key"]; ok {
			if string(key) != `""` {
				return errs.Invalid()
			}
			delete(row, "api_key")
		}
	}
	// notifications.RestoreBackupChannels merges local credentials. A backup
	// is only allowed to contain the empty placeholders emitted by its exporter.
	for _, ch := range b.NotificationChannels {
		if ch.ID <= 0 {
			return errs.Invalid()
		}
		for k, v := range ch.Config {
			if httpx.In(k, channelCredentials) && v != "" {
				return errs.Invalid()
			}
		}
	}
	return nil
}

func validateArchiveRows(q db.Query, b backup) error {
	for _, t := range tables {
		fields, err := columns(q, t)
		if err != nil {
			return err
		}
		for _, row := range b.Data[t] {
			if err := validate(t, row, fields); err != nil {
				return err
			}
		}
	}
	for _, table := range db.BusinessTablesV8() {
		rows := b.Data[table]
		if len(rows) == 0 {
			continue
		}
		cols, err := extensionColumns(q, table)
		if err != nil {
			return err
		}
		hasSyncUID := false
		for _, col := range cols {
			if col.Name == "sync_uid" {
				hasSyncUID = true
				break
			}
		}
		for _, row := range rows {
			if hasSyncUID && (row["sync_uid"] == nil || string(row["sync_uid"]) == "null") {
				_ = row.Set("sync_uid", "")
			}
			if len(row) != len(cols) {
				return errs.Invalid()
			}
			for _, col := range cols {
				if _, err := col.value(row[col.Name]); err != nil {
					return err
				}
			}
		}
	}
	return nil
}
