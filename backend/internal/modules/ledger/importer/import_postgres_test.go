package importer

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"os"
	"testing"

	"github.com/jackc/pgx/v5/pgconn"

	"sky-ledger/internal/platform/db"
)

func TestPostgresImportLockPerBook(t *testing.T) {
	dsn := os.Getenv("LEDGER_TEST_POSTGRES_DSN")
	if dsn == "" {
		t.Skip("LEDGER_TEST_POSTGRES_DSN is not configured")
	}
	root, err := db.OpenPostgresReadOnly(dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	newBook := func() *db.DB {
		t.Helper()
		var seed [16]byte
		if _, err := rand.Read(seed[:]); err != nil {
			t.Fatal(err)
		}
		id := hex.EncodeToString(seed[:])
		schema, err := db.BookPostgresSchema(id)
		if err != nil {
			t.Fatal(err)
		}
		book, err := db.OpenBook(t.Context(), root, id, true)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() {
			defer book.Close()
			if _, err := book.RW.Exec("drop schema " + schema + " cascade"); err != nil {
				t.Error(err)
			}
		})
		return book
	}
	a, b := newBook(), newBook()
	begin := func(book *db.DB) *db.Tx {
		t.Helper()
		tx, err := book.RW.BeginTx(t.Context(), nil)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { tx.Rollback() })
		if _, err := tx.Exec("set local lock_timeout = '500ms'"); err != nil {
			t.Fatal(err)
		}
		return tx
	}
	// Keep A's import transaction open while probing independent connections.
	holder := begin(a)
	if err := lockImport(holder, false); err != nil {
		t.Fatal(err)
	}
	other := begin(b)
	if err := lockImport(other, false); err != nil {
		t.Errorf("book A blocked book B: %v", err)
	}
	var available bool
	if err := begin(b).QueryRow("select pg_try_advisory_xact_lock(7283910452)").Scan(&available); err != nil || !available {
		t.Errorf("import blocked notification log pruning: available=%v err=%v", available, err)
	}
	same := begin(a)
	if err := lockImport(same, true); err != nil {
		t.Fatalf("preview blocked: %v", err)
	}
	var pgErr *pgconn.PgError
	if err := lockImport(same, false); !errors.As(err, &pgErr) || pgErr.Code != "55P03" {
		t.Fatalf("expected same-book import to wait on advisory lock, got %v", err)
	}
	if err := holder.Rollback(); err != nil {
		t.Fatal(err)
	}
	if err := lockImport(begin(a), false); err != nil {
		t.Fatalf("book A stayed locked after rollback: %v", err)
	}
}
