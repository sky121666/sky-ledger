package db

import (
	"path/filepath"
	"testing"
)

func TestSQLiteV8HistoricalIDs(t *testing.T) {
	d, err := Open(filepath.Join(t.TempDir(), "history.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer d.Close()
	tx, err := d.RW.BeginTx(t.Context(), nil)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	checkHistoricalIDs(t, tx)
}

func checkHistoricalIDs(t *testing.T, tx *Tx) {
	t.Helper()
	exec := func(stmt string) {
		t.Helper()
		if _, err := tx.Exec(stmt); err != nil {
			t.Fatal(err)
		}
	}
	next := func(table string, want int64) {
		t.Helper()
		var value int64
		var err error
		if IsPostgres(tx) {
			err = tx.QueryRow("select last_value from " + table + "_id_seq").Scan(&value)
		} else {
			err = tx.QueryRow("select coalesce((select seq from sqlite_sequence where name=?),0)+1", table).Scan(&value)
		}
		if err != nil || value != want {
			t.Fatalf("%s next id=%d, want %d, err=%v", table, value, want, err)
		}
	}
	reset := func(tables ...string) {
		t.Helper()
		if err := ResetBusinessSequences(tx, tables); err != nil {
			t.Fatal(err)
		}
	}
	exec("insert into accounts(id,name,type) values(1,'旧账户','cash')")
	exec(`insert into account_logs(account_id,transaction_id,type,delta_cents,occurred_on,created_at)
		values(1,21,'expense',0,'2026-01-01','2026-01-01T00:00:00Z')`)
	reset("invalid input", "accounts")
	next("transactions", 1)
	reset("transactions")
	next("transactions", 22)
	exec(`insert into transaction_history(transaction_id,action,before_json,after_json,recorded_at,expires_at,claims_digest)
		values(36,'delete','{}','null','2026-01-01T00:00:00Z','2026-01-31T00:00:00Z','')`)
	reset("transactions")
	next("transactions", 37)
	exec(`insert into bank_reports(id,account_id,account_name,start_on,end_on,closing_cents,ledger_cents,difference_cents,imported,created_at,details)
		values(7,60,'旧账户','2026-01-01','2026-01-01',0,0,0,0,'2026-01-01T00:00:00Z','{}')`)
	exec(`insert into bank_links(report_id,account_id,row_key,transaction_id)
		values(7,60,'1234567890123456789012345678901234567890123456789012345678901234',71)`)
	exec(`insert into budget_rollovers(source_month,scope,limit_cents,spent_cents,before_cents,amount_cents,created_at)
		values('2026-01',85,10,5,0,5,'2026-02-01T00:00:00Z')`)
	reset("transactions", "accounts", "categories")
	next("transactions", 72)
	next("accounts", 61)
	next("categories", 86)
	exec(`insert into shopping_receipts(request_key,image_sha256,receipt_json,transaction_id,created_at)
		values('r1','','{}',0,'2026-02-01T00:00:00Z'),('r2','','{}',107,'2026-02-01T00:00:00Z')`)
	reset("transactions")
	next("transactions", 108)
	if err := ResetImportedSequences(tx, map[string]int64{"transactions": 64, "accounts": 93, "tags": 127}); err != nil {
		t.Fatal(err)
	}
	next("tags", 128)
	next("accounts", 94)
	next("transactions", 108)
	id, err := Insert(tx, `insert into transactions(type,amount_cents,account_id,occurred_on,created_at,updated_at)
		values('expense',75,1,'2026-01-01','2026-01-01T00:00:00Z','2026-01-01T00:00:00Z')`)
	if err != nil || id != 108 {
		t.Fatalf("reused historical transaction: id=%d err=%v", id, err)
	}
}

func TestHistorySnapshotsReserveReferences(t *testing.T) {
	d, err := Open(filepath.Join(t.TempDir(), "snapshots.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer d.Close()
	_, err = d.RW.Exec(`insert into transaction_history(transaction_id,action,before_json,after_json,recorded_at,expires_at,claims_digest)
		values(12,'update','{"account_id":114,"to_account_id":123,"category_id":null}','{"account_id":94,"category_id":152,"to_account_id":null}','2026-02-01T00:00:00Z','',''),
		(13,'delete','{"account_id":127,"category_id":125}','null','2026-02-01T00:00:00Z','2026-03-03T00:00:00Z','')`)
	if err != nil {
		t.Fatal(err)
	}
	if err := ResetBusinessSequences(d.RW, []string{"accounts", "categories"}); err != nil {
		t.Fatal(err)
	}
	if id, err := Insert(d.RW, "insert into categories(name,type) values('新分类','expense')"); err != nil || id != 153 {
		t.Errorf("category id=%d, want 153 / %v", id, err)
	}
	if id, err := Insert(d.RW, "insert into accounts(name,type) values('新账户','bank')"); err != nil || id != 128 {
		t.Errorf("account id=%d, want 128 / %v", id, err)
	}
	if _, err := d.RW.Exec(`update transaction_history set after_json='{"account_id":12,"to_account_id":199}' where id=1`); err != nil {
		t.Fatal(err)
	}
	if err := ResetBusinessSequences(d.RW, []string{"accounts"}); err != nil {
		t.Fatal(err)
	}
	if id, err := Insert(d.RW, "insert into accounts(name,type) values('新转账账户','bank')"); err != nil || id != 200 {
		t.Errorf("transfer destination id=%d, want 200 / %v", id, err)
	}
	for _, s := range []string{`{"category_id":9223372036854775807}`, `{"account_id":9223372036854775808}`, `{"to_account_id":-1}`, `{"account_id":0}`} {
		if _, err := d.RW.Exec("update transaction_history set before_json=? where id=1", s); err != nil {
			t.Fatal(err)
		}
		if err := ResetBusinessSequences(d.RW, []string{"accounts", "categories"}); err == nil {
			t.Errorf("accepted out-of-range history %s", s)
		}
	}
}
