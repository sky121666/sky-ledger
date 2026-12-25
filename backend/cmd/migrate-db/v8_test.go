package main

import (
	"bytes"
	"crypto/rand"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"sky-ledger/internal/platform/db"
)

func seedV8Source(t *testing.T) string {
	t.Helper()
	p, _ := seedSQLiteFixture(t)
	d, err := db.Open(p)
	if err != nil {
		t.Fatal(err)
	}
	defer d.Close()
	_, err = d.RW.Exec(`
		insert into transactions(id,type,account_id,amount_cents,occurred_on,created_at,updated_at,suspect_of_id)
			values(11,'expense',1,100,'2026-12-21','2026-12-21T00:00:00Z','2026-12-21T00:00:00Z',1);
		update transactions set suspect_of_id=11 where id=1;
		insert into account_logs(account_id,transaction_id,type,delta_cents,occurred_on,created_at)
			values(1,11,'expense',-100,'2026-12-21','2026-12-21T00:00:00Z');
		update accounts set balance_cents=800;
		insert into auth_sessions(id,user_id,epoch,token_hash,key_tag,device_name,platform,created_at,last_active_at,expires_at)
			values(37,1,0,'test-hash','tag','测试设备','ios','2026-12-01T00:00:00Z','2026-12-02T00:00:00Z','2026-12-31T00:00:00Z');
		insert into bank_reports(id,account_id,account_name,start_on,end_on,closing_cents,ledger_cents,difference_cents,imported,created_at,details)
			values(47,1,'招行','2026-12-01','2026-12-21',800,800,0,1,'2026-12-21T00:00:00Z','{}');
		insert into bank_links(id,report_id,account_id,row_key,transaction_id)
			values(72,47,1,'1234567890123456789012345678901234567890123456789012345678901234',86);
		insert into transaction_history(id,transaction_id,action,before_json,after_json,recorded_at,expires_at,claims_digest)
			values(93,91,'delete','{}','null','2026-12-01T00:00:00Z','2026-12-31T00:00:00Z','');
		insert into tags(id,name) values(151,'已删除');
		delete from tags where id=151;`)
	if err != nil {
		t.Fatal(err)
	}
	return p
}

func openSource(t *testing.T, path string) *db.DB {
	t.Helper()
	d, err := db.OpenSQLiteReadOnly(path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { d.Close() })
	return d
}

func checkV8Copy(t *testing.T, dst *db.DB, r migrationReport) {
	t.Helper()
	checkMigrationHistory(t, dst.RO, r)
	if r.Counts["auth_sessions"] != 1 || r.Counts["bank_links"] != 1 || r.Counts["transaction_history"] != 1 ||
		len(r.Counts) != len(db.AllTables) || r.SourceBalances != 800 || r.SourceTxTotal != 200 || r.SourceLogDeltas != -200 {
		t.Fatalf("incorrect V8 report: %+v", r)
	}
	var ok bool
	err := dst.RO.QueryRow(`select (select suspect_of_id from transactions where id=1)=11 and
		(select suspect_of_id from transactions where id=11)=1 and
		(select count(*) from auth_sessions where id=37 and last_sync_at is null and device_name='测试设备')=1 and
		(select transaction_id from bank_links where id=72 and report_id=47)=86 and
		(select transaction_id from transaction_history where id=93)=91`).Scan(&ok)
	if err != nil || !ok {
		t.Fatalf("copy lost V8 data or self-references: ok=%v, err=%v", ok, err)
	}
	for _, tc := range []struct {
		stmt string
		want int64
	}{
		{"insert into tags(name) values('新标签')", 152},
		{`insert into transactions(type,account_id,amount_cents,occurred_on,created_at,updated_at)
			values('expense',1,1,'2026-12-23','2026-12-23T00:00:00Z','2026-12-23T00:00:00Z')`, 92},
		{`insert into bank_links(report_id,account_id,row_key,transaction_id)
			values(47,1,'0123456789012345678901234567890123456789012345678901234567890123',92)`, 73},
		{`insert into auth_sessions(user_id,epoch,token_hash,key_tag,device_name,platform,created_at,last_active_at,expires_at)
			values(1,0,'test-new','tag','测试','ios','2026-12-01T00:00:00Z','2026-12-02T00:00:00Z','2026-12-31T00:00:00Z')`, 38},
	} {
		if got, err := db.Insert(dst.RW, tc.stmt); err != nil || got != tc.want {
			t.Fatalf("next id=%d, want %d, err=%v", got, tc.want, err)
		}
	}
}

func TestCopyV8WithTemporarySQLite(t *testing.T) {
	src := openSource(t, seedV8Source(t))
	dst, err := db.Open(filepath.Join(t.TempDir(), "target.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer dst.Close()
	report, err := inspectSource(src.RO, false)
	if err != nil {
		t.Fatal(err)
	}
	if err := dst.WithTx(t.Context(), func(tx *db.Tx) error { return copyStore(tx, src.RO, report) }); err != nil {
		t.Fatal(err)
	}
	checkV8Copy(t, dst, report)
}

func TestReadOnlyV7SourceWithoutExtensionTables(t *testing.T) {
	p, _ := seedSQLiteFixture(t)
	d, err := db.Open(p)
	if err != nil {
		t.Fatal(err)
	}
	first := slices.Index(db.AllTables, "import_batches") + 1
	for _, table := range slices.Backward(db.AllTables[first:]) {
		if _, err := d.RW.Exec("drop table " + table); err != nil {
			t.Fatal(err)
		}
	}
	if _, err = d.RW.Exec("drop table ledger_import_meta; drop table sync_meta; drop table sync_changes; delete from schema_migrations where version>=8; pragma user_version=7"); err != nil {
		t.Fatal(err)
	}
	if err = d.Close(); err != nil {
		t.Fatal(err)
	}
	src := openSource(t, p)
	rep, err := runMigration(t.Context(), src, nil, true)
	if err != nil {
		t.Fatal(err)
	}
	checkMigrationHistory(t, src.RO, rep)
	for _, table := range db.AllTables[first:] {
		if n, ok := rep.Counts[table]; !ok || n != 0 {
			t.Fatalf("%s absent from old source: n=%d present=%v", table, n, ok)
		}
	}
	if v, err := db.SchemaVersion(src.RO); err != nil || v != 7 {
		t.Fatalf("legacy source was modified: %d / %v", v, err)
	}
}

func addBook(t *testing.T, root *db.DB, id string, balance int64) {
	t.Helper()
	if _, err := root.RW.Exec("insert into books(id,name,kind,created_at) values(?,'测试账本','family','2026-12-01T00:00:00Z')", id); err != nil {
		t.Fatal(err)
	}
	if _, err := root.RW.Exec("insert into book_members(book_id,name,role,invite_hash,created_at,expires_at) values(?,'成员','viewer',?,'2026-12-01T00:00:00Z','2026-12-02T00:00:00Z')", id, id); err != nil {
		t.Fatal(err)
	}
	child, err := db.OpenBook(t.Context(), root, id, true)
	if err != nil {
		t.Fatal(err)
	}
	defer child.Close()
	if _, err = child.RW.Exec("insert into preferences(id,body) values(1,'{}')"); err != nil {
		t.Fatal(err)
	}
	if _, err = child.RW.Exec("insert into accounts(id,name,type,initial_balance_cents,balance_cents) values(1,'子账户','cash',?,?)", balance, balance); err != nil {
		t.Fatal(err)
	}
}

func seedBooks(t *testing.T) (string, []string) {
	t.Helper()
	path := seedV8Source(t)
	root, err := db.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	var seed [15]byte
	if _, err := rand.Read(seed[:]); err != nil {
		t.Fatal(err)
	}
	ids := []string{fmt.Sprintf("%x01", seed), fmt.Sprintf("%x02", seed)}
	addBook(t, root, ids[1], 300)
	addBook(t, root, ids[0], 200)
	return path, ids
}

func TestDryRunChecksAllBooksAndRefusesMissingSource(t *testing.T) {
	p, ids := seedBooks(t)
	src := openSource(t, p)
	last := filepath.Join(p+".books", ids[1]+".db")
	before, err := os.ReadFile(last)
	if err != nil {
		t.Fatal(err)
	}
	r, err := runMigration(t.Context(), src, nil, true)
	if err != nil {
		t.Fatal(err)
	}
	if len(r.Books) != 2 || r.Books[0].id != ids[0] || r.Books[0].report.SourceBalances != 200 || r.Books[1].report.SourceBalances != 300 || r.Counts["book_members"] != 2 {
		t.Fatalf("incorrect order or book totals: %+v", r)
	}
	if after, err := os.ReadFile(last); err != nil || !bytes.Equal(before, after) {
		t.Fatalf("dry-run changed book: %v", err)
	}
	if err := os.Rename(last, last+".missing"); err != nil {
		t.Fatal(err)
	}
	if _, err := runMigration(t.Context(), src, nil, true); err == nil || !strings.Contains(err.Error(), ids[1]) {
		t.Fatalf("did not reject missing book: %v", err)
	}
	if _, err := os.Stat(last); !os.IsNotExist(err) {
		t.Fatal("missing source recreated")
	}
}

func TestDryRunRefusesUninitializedBook(t *testing.T) {
	p, ids := seedBooks(t)
	src := openSource(t, p)
	child, err := db.Open(filepath.Join(p+".books", ids[1]+".db"))
	if err != nil {
		t.Fatal(err)
	}
	defer child.Close()
	if _, err := child.RW.Exec("delete from preferences where id=1"); err != nil {
		t.Fatal(err)
	}
	if _, err := runMigration(t.Context(), src, nil, true); err == nil ||
		!strings.Contains(err.Error(), ids[1]) || !strings.Contains(err.Error(), "preferences") {
		t.Fatalf("expected uninitialized child failure, got %v", err)
	}
}

func TestInspectV8MigrationSourceBeforeImportRevision(t *testing.T) {
	path := seedV8Source(t)
	src, err := db.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer src.Close()
	if _, err := src.RW.Exec("drop table ledger_import_meta"); err != nil {
		t.Fatal(err)
	}
	if _, err := inspectSource(src.RO, true); err == nil {
		t.Fatal("incomplete V9 accepted")
	}
	if _, err := src.RW.Exec("delete from schema_migrations where version=9; pragma user_version=8"); err != nil {
		t.Fatal(err)
	}
	report, err := inspectSource(src.RO, true)
	if err != nil {
		t.Fatal(err)
	}
	checkMigrationHistory(t, src.RO, report)
	if _, err := src.RW.Exec("drop table transaction_splits"); err != nil {
		t.Fatal(err)
	}
	if _, err := inspectSource(src.RO, true); err == nil {
		t.Fatal("incomplete V8 accepted")
	}
}
