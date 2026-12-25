package db

import (
	"errors"
	"os"
	"path/filepath"
	"sync"
	"testing"
)

func TestSQLiteV8UpgradeImportRevision(t *testing.T) {
	path := filepath.Join(t.TempDir(), "existing.db")
	createLegacySQLite(t, path, 8)
	d, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer d.Close()
	checkImportRevision(t, d)
	initial, err := ImportRevision(d.RO)
	if err != nil {
		t.Fatal(err)
	}
	if err = d.Close(); err != nil {
		t.Fatal(err)
	}
	again, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer again.Close()
	if actual, e := ImportRevision(again.RO); e != nil || actual != initial {
		t.Fatalf("reopened store changed revision: %v", e)
	}
	var count int
	if err := again.RO.QueryRow("select count(*) from accounts where name='旧账户' and balance_cents=1850").Scan(&count); err != nil || count != 1 {
		t.Fatalf("V8 account lost: %v", err)
	}
}

func checkImportRevision(t *testing.T, d *DB) {
	t.Helper()
	a, err := ImportRevision(d.RO)
	if err != nil || a == "" {
		t.Fatalf("missing revision: %v", err)
	}
	var wg sync.WaitGroup
	for range 8 {
		wg.Go(func() {
			if v, err := ImportRevision(d.RO); err != nil || v != a {
				t.Errorf("inconsistent read: %v", err)
			}
		})
	}
	wg.Wait()
	abort := errors.New("stop after rotation")
	err = d.WithTx(t.Context(), func(tx *Tx) error {
		if err := RotateImportRevision(tx); err != nil {
			return err
		}
		if b, err := ImportRevision(tx); err != nil || b == a {
			return errors.New("revision did not change")
		}
		return abort
	})
	if !errors.Is(err, abort) {
		t.Fatal(err)
	}
	if b, e := ImportRevision(d.RO); e != nil || a != b {
		t.Fatalf("failed transaction invalidated previews: %v", e)
	}
}

func TestPostgresV8UpgradeImportRevisionWhenConfigured(t *testing.T) {
	dsn := os.Getenv("LEDGER_TEST_POSTGRES_DSN")
	if dsn == "" {
		t.Skip("LEDGER_TEST_POSTGRES_DSN is not configured")
	}
	d, err := OpenWithOptions(Options{Driver: DriverPostgres, DSN: dsn})
	if err != nil {
		t.Fatal(err)
	}
	defer d.Close()
	checkImportRevision(t, d)
	tx, err := d.RW.BeginTx(t.Context(), nil)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	// Reproduce a live V8 journal entirely inside this rolled-back transaction.
	if _, err = tx.Exec("drop table ledger_import_meta, sync_meta, sync_changes; delete from schema_migrations where version>=9; update ledger_schema_meta set version=8"); err != nil {
		t.Fatal(err)
	}
	if err = migratePostgres(tx); err != nil {
		t.Fatal(err)
	}
	if v, err := ImportRevision(tx); err != nil || v == "" {
		t.Fatalf("missing PG V9 import metadata: %v", err)
	}
}
