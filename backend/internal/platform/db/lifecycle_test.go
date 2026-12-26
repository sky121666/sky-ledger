package db

import (
	"context"
	"os"
	"path/filepath"
	"testing"
)

func TestSQLiteQuiesceAndUnquiesce(t *testing.T) {
	path := filepath.Join(t.TempDir(), "lifecycle.db")
	d, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer d.Close()

	ctx := context.Background()
	if err := d.WithTx(ctx, func(tx *Tx) error {
		_, e := tx.Exec("insert into preferences(id,body) values(1,?)", `{"currency":"CNY"}`)
		return e
	}); err != nil {
		t.Fatal(err)
	}

	// Invalid checkpoint mode is rejected.
	if _, _, _, err := d.Checkpoint(ctx, "INVALID"); err == nil {
		t.Fatal("expected error for invalid checkpoint mode")
	}

	if err := d.Quiesce(ctx); err != nil {
		t.Fatalf("Quiesce failed: %v", err)
	}
	if info, err := os.Stat(path + "-wal"); err == nil && info.Size() != 0 {
		t.Fatalf("expected WAL to be truncated to 0 bytes, got %d", info.Size())
	}

	d.Unquiesce()
	var body string
	if err := d.RO.QueryRowContext(ctx, "select body from preferences where id=1").Scan(&body); err != nil {
		t.Fatalf("read after Unquiesce failed: %v", err)
	}
	if body != `{"currency":"CNY"}` {
		t.Fatalf("unexpected body: %q", body)
	}
}
