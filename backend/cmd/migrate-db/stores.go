package main

import (
	"context"
	"fmt"

	"sky-ledger/internal/platform/db"
)

type bookReport struct {
	id     string
	report migrationReport
}

// Keep one read snapshot per source while validating and copying its rows. All
// destination schemas and rows share a single transaction, with main first.
func runMigration(ctx context.Context, src, dst *db.DB, dryRun bool) (migrationReport, error) {
	var report migrationReport
	main, err := src.RO.BeginTx(ctx, nil)
	if err != nil {
		return report, err
	}
	defer main.Rollback()
	report, err = inspectSource(main, dryRun)
	if err != nil {
		return report, err
	}
	if dst != nil {
		if err := ensureTargetEmpty(dst.RO); err != nil {
			return report, err
		}
	}
	if report.Counts["books"] > 0 {
		books, err := db.Select[struct {
			ID string `json:"id"`
		}](main, "select id from books order by id")
		if err != nil {
			return report, err
		}
		for _, b := range books {
			schema, err := db.BookPostgresSchema(b.ID)
			if err != nil {
				return report, err
			}
			if dst != nil {
				var exists bool
				if err := dst.RO.QueryRowContext(ctx, "select exists(select 1 from pg_namespace where nspname=?)", schema).Scan(&exists); err != nil {
					return report, err
				}
				if exists {
					return report, fmt.Errorf("target schema %s already exists; refusing to overwrite", schema)
				}
			}
			report.Books = append(report.Books, bookReport{id: b.ID})
		}
	}
	process := func(tx *db.Tx) error {
		if tx != nil {
			if err := copyStore(tx, main, report); err != nil {
				return err
			}
		}
		for i, b := range report.Books {
			child, err := migrateBook(ctx, src, b.id, tx)
			if err != nil {
				return fmt.Errorf("book %s: %w", b.id, err)
			}
			report.Books[i].report = child
		}
		return nil
	}
	if dryRun {
		err = process(nil)
	} else if dst == nil {
		err = fmt.Errorf("target PostgreSQL database is required")
	} else {
		err = dst.WithTx(ctx, process)
	}
	return report, err
}

func migrateBook(ctx context.Context, root *db.DB, id string, target *db.Tx) (migrationReport, error) {
	var report migrationReport
	child, err := db.OpenSQLiteBookReadOnly(ctx, root, id)
	if err != nil {
		return report, err
	}
	defer child.Close()
	src, err := child.RO.BeginTx(ctx, nil)
	if err != nil {
		return report, err
	}
	defer src.Rollback()
	report, err = inspectSource(src, target == nil)
	if err != nil {
		return report, err
	}
	if report.Counts["books"] != 0 {
		return report, fmt.Errorf("nested book metadata is not supported")
	}
	// The runtime only opens registered books with initialized preferences.
	// Check the same source snapshot for both dry runs and actual copies.
	var ready bool
	if err := src.QueryRow("select exists(select 1 from preferences where id=1)").Scan(&ready); err != nil {
		return report, err
	}
	if !ready {
		return report, fmt.Errorf("uninitialized book: missing preferences id=1")
	}
	if target == nil {
		return report, nil
	}
	if err := db.CreateBookForMigration(target, id); err != nil {
		return report, err
	}
	return report, copyStore(target, src, report)
}

func inspectSource(src db.Query, dryRun bool) (migrationReport, error) {
	report := migrationReport{Counts: make(map[string]int64, len(db.AllTables)), DryRun: dryRun}
	version, err := db.SchemaVersion(src)
	if err != nil {
		return report, err
	}
	if version > db.CurrentSchemaVersion {
		return report, fmt.Errorf("unsupported SQLite schema version %d", version)
	}
	if version >= 9 {
		if _, err := db.ImportRevision(src); err != nil {
			return report, fmt.Errorf("source schema v%d has invalid import metadata: %w", version, err)
		}
	}
	tables, err := existingSQLiteTables(src)
	if err != nil {
		return report, err
	}
	for _, table := range db.AllTables {
		if !tables[table] {
			if version >= 8 {
				return report, fmt.Errorf("source schema v%d missing table %s", version, table)
			}
			report.Counts[table] = 0
			continue
		}
		n, err := tableCount(src, table)
		if err != nil {
			return report, fmt.Errorf("count source %s: %w", table, err)
		}
		report.Counts[table] = n
	}
	if err = checkBalances(src); err != nil {
		return report, fmt.Errorf("source integrity check failed: %w", err)
	}
	var invalidFK bool
	if err := src.QueryRow("select exists(select 1 from pragma_foreign_key_check)").Scan(&invalidFK); err != nil {
		return report, err
	}
	if invalidFK {
		return report, fmt.Errorf("source integrity check failed: invalid foreign key")
	}
	report.SourceBalances, report.SourceTxTotal, report.SourceLogDeltas, err = sumTotals(src)
	return report, err
}
