package main

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"sky-ledger/internal/platform/db"
)

const (
	batchDetails = `[{"line_no":1,"transaction_id":1,"amount_cents":100,"status":"imported","remark":"午饭"}]`
	syncResult   = `{"op_id":"fixture-op","status":"applied","transaction":{"id":1,"amount_cents":100}}`
)

func seedSQLiteFixture(t *testing.T) (string, []byte) {
	t.Helper()
	p := filepath.Join(t.TempDir(), "source.db")
	d, err := db.Open(p)
	if err != nil {
		t.Fatal(err)
	}
	stamp := "2026-12-21T00:00:00Z"
	stmts := []string{
		`INSERT INTO users(id,username,display_name,password,created_at,epoch) VALUES(1,'Sky','Sky','$2a$10$aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa','` + stamp + `',0)`,
		`INSERT INTO preferences(id,body) VALUES(1,'{"theme":"stone"}')`,
		`INSERT INTO accounts(id,name,type,icon,initial_balance_cents,balance_cents,credit_limit_cents,note,is_archived,sort_order) VALUES(1,'招行','bank','landmark',1000,900,0,'',0,0)`,
		`INSERT INTO categories(id,name,type,icon,sort_order,is_default) VALUES(1,'餐饮','expense','utensils',0,1)`,
		`INSERT INTO transactions(id,type,amount_cents,account_id,to_account_id,category_id,tags,occurred_on,remark,created_at,updated_at) VALUES(1,'expense',100,1,NULL,1,'[]','2026-12-21','午饭','` + stamp + `','` + stamp + `')`,
		`INSERT INTO account_logs(id,account_id,transaction_id,type,delta_cents,occurred_on,remark,category_name,category_icon,created_at) VALUES(1,1,1,'expense',-100,'2026-12-21','午饭','餐饮','utensils','` + stamp + `')`,
		`INSERT INTO requests(id,key,response) VALUES(5,'idemp-5','{"id":1}')`,
		`INSERT INTO import_batches(id,source,created_at,imported,skipped,duplicated,undone,details) VALUES(17,'wechat','` + stamp + `',1,0,0,0,'` + batchDetails + `')`,
		`INSERT INTO sync_operations(op_id,request_hash,result,created_at) VALUES('fixture-op','fixture-hash','` + syncResult + `','` + stamp + `')`,
		`INSERT INTO providers(id,name,base_url,model,api_key,is_default,allow_data_upload,allow_private_ip) VALUES(3,'p','https://example.invalid/v1','m','k',1,0,0)`,
		`INSERT INTO notification_channels(id,type,name,enabled,events,schedule_hour,config,created_at,updated_at) VALUES(4,'webhook','w',1,'["budget_alert"]',-1,'{"webhook_url":"https://example.invalid"}','` + stamp + `','` + stamp + `')`,
	}
	for _, s := range stmts {
		if _, err = d.RW.Exec(s); err != nil {
			_ = d.Close()
			t.Fatalf("seed %s: %v", s, err)
		}
	}
	_ = d.Close()
	raw, err := os.ReadFile(p)
	if err != nil {
		t.Fatal(err)
	}
	return p, raw
}

func checkMigrationHistory(t *testing.T, q db.Query, rep migrationReport) {
	t.Helper()
	if rep.Counts["import_batches"] != 1 || rep.Counts["sync_operations"] != 1 {
		t.Fatalf("migration report missing import or sync history: %+v", rep.Counts)
	}
	var details, result string
	if err := q.QueryRow(`select details from import_batches where id=17 and source='wechat' and imported=1
		and skipped=0 and duplicated=0 and undone=0 and created_at='2026-12-21T00:00:00Z'`).Scan(&details); err != nil || details != batchDetails {
		t.Fatalf("import batch mismatch: details=%q err=%v", details, err)
	}
	if err := q.QueryRow(`select result from sync_operations where op_id='fixture-op' and request_hash='fixture-hash'
		and created_at='2026-12-21T00:00:00Z'`).Scan(&result); err != nil || result != syncResult {
		t.Fatalf("sync operation mismatch: result=%q err=%v", result, err)
	}
}

func TestDryRunLeavesSourceUntouched(t *testing.T) {
	p, before := seedSQLiteFixture(t)
	src, err := db.OpenSQLiteReadOnly(p)
	if err != nil {
		t.Fatal(err)
	}
	defer src.Close()
	rep, err := runMigration(context.Background(), src, nil, true)
	if err != nil {
		t.Fatal(err)
	}
	if rep.Counts["transactions"] != 1 || rep.Counts["requests"] != 1 || rep.SourceBalances != 900 || rep.SourceLogDeltas != -100 {
		t.Fatalf("unexpected dry-run report: %+v", rep)
	}
	checkMigrationHistory(t, src.RO, rep)
	after, err := os.ReadFile(p)
	if err != nil || string(after) != string(before) {
		t.Fatal("read-only dry-run modified source SQLite file")
	}
}

func TestMigrateSQLiteToPostgresWhenConfigured(t *testing.T) {
	dsn := os.Getenv("LEDGER_TEST_POSTGRES_DSN")
	if dsn == "" {
		t.Skip("LEDGER_TEST_POSTGRES_DSN is not configured")
	}
	p, _ := seedSQLiteFixture(t)
	src, err := db.OpenSQLiteReadOnly(p)
	if err != nil {
		t.Fatal(err)
	}
	defer src.Close()

	dst, err := db.OpenWithOptions(db.Options{Driver: db.DriverPostgres, DSN: dsn})
	if err != nil {
		t.Fatal(err)
	}
	defer dst.Close()
	if _, err = dst.RW.Exec(db.TruncateAllPostgresSQL()); err != nil {
		t.Fatal(err)
	}

	if _, err = runMigration(context.Background(), src, dst, true); err != nil {
		t.Fatalf("dry-run against empty PG failed: %v", err)
	}
	if n, _ := tableCount(dst.RO, "users"); n != 0 {
		t.Fatalf("dry-run wrote %d rows to users", n)
	}

	rep, err := runMigration(context.Background(), src, dst, false)
	if err != nil {
		t.Fatalf("migration failed: %v", err)
	}
	if rep.Counts["requests"] != 1 || rep.Counts["transactions"] != 1 {
		t.Fatalf("unexpected report: %+v", rep)
	}
	checkMigrationHistory(t, dst.RO, rep)

	// Non-empty target must be rejected even if only requests has a row.
	if _, err = runMigration(context.Background(), src, dst, false); err == nil {
		t.Fatal("expected non-empty target PostgreSQL to be rejected")
	}

	// Inserting into BIGSERIAL tables (including requests with max id=5) must not hit 23505.
	var newReqID int64
	if err = dst.RW.QueryRow("insert into requests(key,response) values('idemp-new','{}') returning id").Scan(&newReqID); err != nil || newReqID <= 5 {
		t.Fatalf("requests sequence not reset properly: id=%d err=%v", newReqID, err)
	}
	var newProvID int64
	if err = dst.RW.QueryRow("insert into providers(name,base_url,model) values('p2','https://example.invalid','m2') returning id").Scan(&newProvID); err != nil || newProvID <= 3 {
		t.Fatalf("providers sequence not reset properly: id=%d err=%v", newProvID, err)
	}
	var newBatchID int64
	if err = dst.RW.QueryRow(`insert into import_batches(source,created_at,imported,skipped,duplicated,details)
		values('sky','2026-12-22T00:00:00Z',0,0,0,'[]') returning id`).Scan(&newBatchID); err != nil || newBatchID <= 17 {
		t.Fatalf("import_batches sequence not reset properly: id=%d err=%v", newBatchID, err)
	}
}
