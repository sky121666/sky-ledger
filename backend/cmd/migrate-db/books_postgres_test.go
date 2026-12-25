package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"sky-ledger/internal/platform/db"
)

func TestMigrateBooksToPostgresWhenConfigured(t *testing.T) {
	dsn := os.Getenv("LEDGER_TEST_POSTGRES_DSN")
	if dsn == "" {
		t.Skip("LEDGER_TEST_POSTGRES_DSN is not configured")
	}
	path, ids := seedBooks(t)
	src := openSource(t, path)
	dst, err := db.OpenWithOptions(db.Options{Driver: db.DriverPostgres, DSN: dsn})
	if err != nil {
		t.Fatal(err)
	}
	defer dst.Close()
	if _, err = dst.RW.Exec(db.TruncateAllPostgresSQL()); err != nil {
		t.Fatal(err)
	}
	checkEmpty := func() {
		t.Helper()
		if err := ensureTargetEmpty(dst.RO); err != nil {
			t.Fatal(err)
		}
		for _, id := range ids {
			schema, err := db.BookPostgresSchema(id)
			if err != nil {
				t.Fatal(err)
			}
			var exists bool
			if err = dst.RO.QueryRow("select exists(select 1 from pg_namespace where nspname=?)", schema).Scan(&exists); err != nil || exists {
				t.Fatalf("unexpected child schema %s: %v / %v", schema, exists, err)
			}
		}
	}
	if _, err = runMigration(t.Context(), src, dst, true); err != nil {
		t.Fatal(err)
	}
	checkEmpty()
	// The last source is missing after the main and first child's data have
	// already been copied. Neither the rows nor the new namespace may survive.
	last := filepath.Join(path+".books", ids[1]+".db")
	if err = os.Rename(last, last+".missing"); err != nil {
		t.Fatal(err)
	}
	if _, err = runMigration(t.Context(), src, dst, false); err == nil || !strings.Contains(err.Error(), ids[1]) {
		t.Fatalf("unexpected result on missing second book: %v", err)
	}
	checkEmpty()
	if err = os.Rename(last+".missing", last); err != nil {
		t.Fatal(err)
	}
	report, err := runMigration(t.Context(), src, dst, false)
	if err != nil {
		t.Fatal(err)
	}
	for _, id := range ids {
		schema, err := db.BookPostgresSchema(id)
		if err != nil {
			t.Fatal(err)
		}
		// Only the two random child schemas just created by this test.
		defer func() {
			if _, err := dst.RW.Exec("drop schema " + schema + " cascade"); err != nil {
				t.Error(err)
			}
		}()
	}
	if len(report.Books) != 2 || report.Counts["book_members"] != 2 {
		t.Fatalf("missing books in report: %+v", report)
	}
	checkV8Copy(t, dst, report)
	for i, id := range ids {
		child, err := db.OpenBook(t.Context(), dst, id, false)
		if err != nil {
			t.Fatal(err)
		}
		var ok bool
		err = child.RO.QueryRow(`select (select balance_cents from accounts where id=1)=? and
			exists(select 1 from preferences where id=1) and
			not exists(select 1 from users) and not exists(select 1 from auth_sessions) and
			not exists(select 1 from books) and not exists(select 1 from book_members) and
			(select count(*) from schema_migrations)=10 and (select count(*) from ledger_import_meta)=1 and (select count(*) from sync_meta)=1`, 200+i*100).Scan(&ok)
		child.Close()
		if err != nil || !ok {
			t.Fatalf("book %s was mixed with another schema: %v / %v", id, ok, err)
		}
	}
	// The empty main store alone is insufficient if child schemas already exist.
	if _, err = dst.RW.Exec(db.TruncateAllPostgresSQL()); err != nil {
		t.Fatal(err)
	}
	if _, err = runMigration(t.Context(), src, dst, true); err == nil || !strings.Contains(err.Error(), "already exists") {
		t.Fatalf("existing schema was not protected: %v", err)
	}
}
