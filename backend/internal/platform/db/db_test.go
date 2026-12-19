package db

import (
	"context"
	"database/sql"
	"errors"
	"testing"
)

func TestWALPools(t *testing.T) {
	d, e := Open(":memory:")
	if e != nil {
		t.Fatal(e)
	}
	defer d.Close()
	if d.RW.Stats().MaxOpenConnections != 1 || d.RO.Stats().MaxOpenConnections != 4 {
		t.Fatal("pool limits")
	}
	for k, want := range map[string]string{"journal_mode": "wal", "query_only": "1", "busy_timeout": "5000", "foreign_keys": "1", "user_version": "1"} {
		var got string
		if e = d.RO.QueryRow("pragma " + k).Scan(&got); e != nil || got != want {
			t.Fatalf("%s: %s %v", k, got, e)
		}
	}
	if _, e = d.RO.Exec("delete from accounts"); e == nil {
		t.Fatal("RO accepted a write")
	}
	stop := errors.New("rollback")
	e = d.WithTx(context.Background(), func(tx *sql.Tx) error {
		if _, e := tx.Exec("insert into tags(name) values('test')"); e != nil {
			return e
		}
		var n int
		if e := d.RO.QueryRow("select count(*) from tags").Scan(&n); e != nil {
			return e
		}
		if n != 0 {
			t.Error("dirty read")
		}
		return stop
	})
	if !errors.Is(e, stop) {
		t.Fatal(e)
	}
	var n int
	if e = d.RO.QueryRow("select count(*) from tags").Scan(&n); e != nil || n != 0 {
		t.Fatal(n, e)
	}
}
