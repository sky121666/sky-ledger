package db

import (
	"context"
	"database/sql"
	"errors"
	"os"
	"path/filepath"
	"strconv"
	"testing"
)

func TestMigrateLegacyNotificationChannelsConstraint(t *testing.T) {
	p := filepath.Join(t.TempDir(), "legacy.db")
	raw, e := sql.Open("sqlite", p+"?_pragma=foreign_keys(1)")
	if e != nil {
		t.Fatal(e)
	}
	if _, e = raw.Exec(schema); e != nil {
		t.Fatal(e)
	}
	if _, e = raw.Exec(`DROP TABLE notification_logs; DROP TABLE notification_channels;
CREATE TABLE notification_channels(id INTEGER PRIMARY KEY AUTOINCREMENT,type TEXT NOT NULL CHECK(type IN ('wecom','dingtalk','email','wechat_mp')),name TEXT NOT NULL,enabled INTEGER NOT NULL DEFAULT 1,events TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(events)),schedule_hour INTEGER NOT NULL DEFAULT 9,config TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(config)),last_status TEXT DEFAULT '',last_error TEXT DEFAULT '',last_sent_at TEXT DEFAULT '',created_at TEXT NOT NULL,updated_at TEXT NOT NULL) STRICT;
CREATE TABLE notification_logs(id INTEGER PRIMARY KEY AUTOINCREMENT,channel_id INTEGER REFERENCES notification_channels(id) ON DELETE CASCADE,channel_name TEXT NOT NULL,channel_type TEXT NOT NULL,event TEXT NOT NULL,title TEXT NOT NULL,status TEXT NOT NULL,error TEXT DEFAULT '',latency_ms INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL) STRICT;
INSERT INTO notification_channels(type,name,enabled,events,schedule_hour,config,created_at,updated_at) VALUES('wecom','old',1,'[]',9,'{}','2026-01-01T00:00:00Z','2026-01-01T00:00:00Z');
INSERT INTO notification_logs(channel_id,channel_name,channel_type,event,title,status,created_at) VALUES(1,'old','wecom','test','hello','sent','2026-01-01T00:00:00Z');`); e != nil {
		t.Fatal(e)
	}
	_ = raw.Close()

	d, e := Open(p)
	if e != nil {
		t.Fatal(e)
	}
	defer d.Close()

	var chCount, logCount int
	if e = d.RO.QueryRow("select count(*) from notification_channels where name='old'").Scan(&chCount); e != nil || chCount != 1 {
		t.Fatalf("channels lost: %d %v", chCount, e)
	}
	if e = d.RO.QueryRow("select count(*) from notification_logs where title='hello'").Scan(&logCount); e != nil || logCount != 1 {
		t.Fatalf("logs lost: %d %v", logCount, e)
	}
	for _, typ := range []string{"webhook", "bark", "feishu"} {
		if _, e = d.RW.Exec("insert into notification_channels(type,name,created_at,updated_at) values(?,?,?,?)", typ, typ, "2026-01-01T00:00:00Z", "2026-01-01T00:00:00Z"); e != nil {
			t.Fatalf("insert %s failed after migration: %v", typ, e)
		}
	}
}

func TestMigrateLegacyProvidersAddsAIConsentColumns(t *testing.T) {
	p := filepath.Join(t.TempDir(), "legacy-providers.db")
	raw, err := sql.Open("sqlite", p+"?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = raw.Exec(schema); err != nil {
		raw.Close()
		t.Fatal(err)
	}
	if _, err = raw.Exec(`CREATE TABLE providers_legacy(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT NOT NULL,base_url TEXT NOT NULL,model TEXT NOT NULL,api_key TEXT DEFAULT '',is_default INTEGER DEFAULT 0) STRICT;
INSERT INTO providers_legacy(name,base_url,model,api_key,is_default) VALUES('legacy','https://example.invalid/v1','demo','',1);
DROP TABLE providers;
ALTER TABLE providers_legacy RENAME TO providers;`); err != nil {
		raw.Close()
		t.Fatal(err)
	}
	if err = raw.Close(); err != nil {
		t.Fatal(err)
	}

	d, err := Open(p)
	if err != nil {
		t.Fatal(err)
	}
	defer d.Close()
	var upload, private bool
	if err = d.RO.QueryRow("select allow_data_upload,allow_private_ip from providers where id=1").Scan(&upload, &private); err != nil {
		t.Fatal(err)
	}
	if upload || private {
		t.Fatalf("legacy provider was not safely defaulted: upload=%v private=%v", upload, private)
	}
}

func TestMigrateLegacyBudgetKeyIndex(t *testing.T) {
	p := filepath.Join(t.TempDir(), "legacy-budget.db")
	raw, err := sql.Open("sqlite", p+"?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = raw.Exec(schema); err != nil {
		raw.Close()
		t.Fatal(err)
	}
	if _, err = raw.Exec(`DROP INDEX budget_key; CREATE UNIQUE INDEX budget_key ON budgets(month,ifnull(category_id,0)); PRAGMA user_version=1;`); err != nil {
		raw.Close()
		t.Fatal(err)
	}
	if err = raw.Close(); err != nil {
		t.Fatal(err)
	}

	d, err := Open(p)
	if err != nil {
		t.Fatal(err)
	}
	defer d.Close()
	for _, limit := range []int64{10000, 20000} {
		var got int64
		if err = d.RW.QueryRow("insert into budgets(month,category_id,limit_cents) values(?,null,?) on conflict (month,(coalesce(category_id,0))) do update set limit_cents=excluded.limit_cents returning limit_cents", "2026-12", limit).Scan(&got); err != nil {
			t.Fatalf("upsert failed after legacy budget_key migration: %v", err)
		}
		if got != limit {
			t.Fatalf("got %d want %d", got, limit)
		}
	}
}

func TestWALPools(t *testing.T) {
	d, e := Open(":memory:")
	if e != nil {
		t.Fatal(e)
	}
	defer d.Close()
	if d.RW.Stats().MaxOpenConnections != 1 || d.RO.Stats().MaxOpenConnections != 4 {
		t.Fatal("pool limits")
	}
	for k, want := range map[string]string{"journal_mode": "wal", "query_only": "1", "busy_timeout": "5000", "foreign_keys": "1", "user_version": strconv.Itoa(CurrentSchemaVersion)} {
		var got string
		if e = d.RO.QueryRow("pragma " + k).Scan(&got); e != nil || got != want {
			t.Fatalf("%s: %s %v", k, got, e)
		}
	}
	if _, e = d.RO.Exec("delete from accounts"); e == nil {
		t.Fatal("RO accepted a write")
	}
	stop := errors.New("rollback")
	e = d.WithTx(context.Background(), func(tx *Tx) error {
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

func TestRebindPostgresPlaceholders(t *testing.T) {
	got := rebind(DriverPostgres, "select '?' literal, \"?\" quoted, a=? and b=?")
	want := "select '?' literal, \"?\" quoted, a=$1 and b=$2"
	if got != want {
		t.Fatalf("rebind mismatch: %q", got)
	}
}

func TestPostgresOpenWhenConfigured(t *testing.T) {
	dsn := os.Getenv("LEDGER_TEST_POSTGRES_DSN")
	if dsn == "" {
		t.Skip("LEDGER_TEST_POSTGRES_DSN is not configured")
	}
	d, err := OpenWithOptions(Options{Driver: DriverPostgres, DSN: dsn})
	if err != nil {
		t.Fatal(err)
	}
	defer d.Close()
	if d.driver != DriverPostgres {
		t.Fatalf("driver=%q", d.driver)
	}
	if _, err = d.RW.Exec("insert into tags(name) values(?) on conflict (name) do nothing", "postgres-test"); err != nil {
		t.Fatal(err)
	}
	ver, err := SchemaVersion(d.RO)
	if err != nil || ver != CurrentSchemaVersion {
		t.Fatalf("schema version=%d err=%v want=%d", ver, err, CurrentSchemaVersion)
	}
	// Invalid JSON must be rejected by the PostgreSQL v2 IS JSON constraint.
	if _, err = d.RW.Exec("insert into templates(body) values(?)", "{not-json"); err == nil {
		t.Fatal("expected PostgreSQL IS JSON check constraint to reject invalid JSON")
	}
	// Verify v3 partial unique indexes allow multiple empty keys and reject duplicate non-empty keys.
	accID, err := Insert(d.RW, "insert into accounts(name,type,initial_balance_cents,balance_cents) values('idx-test','cash',10000,10000)")
	if err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if _, err = d.RW.Exec("insert into transactions(type,amount_cents,account_id,tags,occurred_on,remark,client_key,external_ref,created_at,updated_at) values('expense',100,?,'[]','2026-12-01','ok','','','2026-12-01T00:00:00Z','2026-12-01T00:00:00Z')", accID); err != nil {
			t.Fatalf("empty dedup keys should be allowed: %v", err)
		}
	}
	if _, err = d.RW.Exec("insert into transactions(type,amount_cents,account_id,tags,occurred_on,remark,client_key,external_ref,created_at,updated_at) values('expense',100,?,'[]','2026-12-01','k1','ck-dup','ext-1','2026-12-01T00:00:00Z','2026-12-01T00:00:00Z')", accID); err != nil {
		t.Fatal(err)
	}
	if _, err = d.RW.Exec("insert into transactions(type,amount_cents,account_id,tags,occurred_on,remark,client_key,external_ref,created_at,updated_at) values('expense',100,?,'[]','2026-12-01','k2','ck-dup','','2026-12-01T00:00:00Z','2026-12-01T00:00:00Z')", accID); err == nil {
		t.Fatal("expected PostgreSQL tx_client_key unique index violation")
	}
	if _, err = d.RW.Exec("insert into transactions(type,amount_cents,account_id,tags,occurred_on,remark,client_key,external_ref,created_at,updated_at) values('expense',100,?,'[]','2026-12-01','e2','','ext-1','2026-12-01T00:00:00Z','2026-12-01T00:00:00Z')", accID); err == nil {
		t.Fatal("expected PostgreSQL tx_external_ref unique index violation")
	}
}

func TestRejectsFutureSQLiteSchemaVersion(t *testing.T) {
	p := filepath.Join(t.TempDir(), "future.db")
	raw, err := sql.Open("sqlite", p)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = raw.Exec("PRAGMA user_version=99"); err != nil {
		raw.Close()
		t.Fatal(err)
	}
	_ = raw.Close()
	if _, err = Open(p); err == nil {
		t.Fatal("expected future schema version to fail startup")
	}
}

func TestMigrateSQLiteV2ToV3Idempotent(t *testing.T) {
	p := filepath.Join(t.TempDir(), "v2.db")
	raw, err := sql.Open("sqlite", p+"?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = raw.Exec(schema); err != nil {
		raw.Close()
		t.Fatal(err)
	}
	if _, err = raw.Exec(`INSERT INTO accounts(name,type,initial_balance_cents,balance_cents) VALUES('现金','cash',1000,1000);
INSERT INTO transactions(type,amount_cents,account_id,tags,occurred_on,remark,created_at,updated_at) VALUES('expense',100,1,'[]','2026-12-01','coffee','2026-12-01T00:00:00Z','2026-12-01T00:00:00Z');
PRAGMA user_version=2;`); err != nil {
		raw.Close()
		t.Fatal(err)
	}
	if err = raw.Close(); err != nil {
		t.Fatal(err)
	}
	for i := range 2 {
		d, err := Open(p)
		if err != nil {
			t.Fatalf("open #%d: %v", i+1, err)
		}
		ver, err := SchemaVersion(d.RO)
		if err != nil || ver != CurrentSchemaVersion {
			d.Close()
			t.Fatalf("open #%d schema_version=%d err=%v", i+1, ver, err)
		}
		if i == 0 {
			if _, err = d.RW.Exec("insert into duplicate_ignore_rules(type,amount_cents,remark,created_at) values('expense',100,'coffee','2026-12-01T00:00:00Z')"); err != nil {
				t.Fatal(err)
			}
		}
		var amount int64
		if err = d.RO.QueryRow("select amount_cents from duplicate_ignore_rules where remark='coffee'").Scan(&amount); err != nil || amount != 100 {
			t.Fatalf("rule amount=%d err=%v", amount, err)
		}
		var ck, source, ext string
		var suspect, refundOf sql.NullInt64
		var excl int
		if err = d.RO.QueryRow("select client_key,external_source,external_ref,suspect_of_id,exclude_from_stats,refund_of_id from transactions where id=1").Scan(&ck, &source, &ext, &suspect, &excl, &refundOf); err != nil {
			d.Close()
			t.Fatalf("open #%d scan failed: %v", i+1, err)
		}
		if ck != "" || source != "" || ext != "" || suspect.Valid || excl != 0 || refundOf.Valid {
			d.Close()
			t.Fatalf("unexpected defaults: %q %q %q %v %d %v", ck, source, ext, suspect, excl, refundOf)
		}
		d.Close()
	}
	// Verify SQLite v3 partial unique indexes allow multiple empty keys and reject duplicate non-empty keys.
	d, err := Open(p)
	if err != nil {
		t.Fatal(err)
	}
	defer d.Close()
	for range 2 {
		if _, err = d.RW.Exec("insert into transactions(type,amount_cents,account_id,tags,occurred_on,remark,client_key,external_ref,created_at,updated_at) values('expense',10,1,'[]','2026-12-01','ok','','','2026-12-01T00:00:00Z','2026-12-01T00:00:00Z')"); err != nil {
			t.Fatalf("empty dedup keys should be allowed: %v", err)
		}
	}
	if _, err = d.RW.Exec("insert into transactions(type,amount_cents,account_id,tags,occurred_on,remark,client_key,external_ref,created_at,updated_at) values('expense',10,1,'[]','2026-12-01','k1','ck-1','ext-1','2026-12-01T00:00:00Z','2026-12-01T00:00:00Z')"); err != nil {
		t.Fatal(err)
	}
	if _, err = d.RW.Exec("insert into transactions(type,amount_cents,account_id,tags,occurred_on,remark,client_key,external_ref,created_at,updated_at) values('expense',10,1,'[]','2026-12-01','k2','ck-1','','2026-12-01T00:00:00Z','2026-12-01T00:00:00Z')"); err == nil {
		t.Fatal("expected SQLite tx_client_key unique index violation")
	}
	if _, err = d.RW.Exec("insert into transactions(type,amount_cents,account_id,tags,occurred_on,remark,client_key,external_ref,created_at,updated_at) values('expense',10,1,'[]','2026-12-01','e2','','ext-1','2026-12-01T00:00:00Z','2026-12-01T00:00:00Z')"); err == nil {
		t.Fatal("expected SQLite tx_external_ref unique index violation")
	}
}

func TestSQLiteV6PreservesExistingImportKeys(t *testing.T) {
	path := filepath.Join(t.TempDir(), "v6.db")
	createLegacySQLite(t, path, 6)
	d, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer d.Close()
	var ok bool
	err = d.RO.QueryRow(`select (select count(*) from import_batches)=0 and
 (select balance_cents from accounts where name='旧账户')=1850 and
 (select response from requests where key='bill:wx:old')='{"dedup":"manual"}' and
 (select count(*) from schema_migrations where version in (7,8,9,10,11,12,13))=7 and
 (select user_version from pragma_user_version)=13`).Scan(&ok)
	if err != nil || !ok {
		t.Fatalf("v6 upgrade lost data: ok=%v err=%v", ok, err)
	}
}

func TestSQLiteFileURI(t *testing.T) {
	cases := []struct {
		path  string
		query string
		want  string
	}{
		{"/tmp/ledger.db", "_pragma=foreign_keys(1)", "file:///tmp/ledger.db?_pragma=foreign_keys(1)"},
		{`C:\Users\runner\AppData\ledger.db`, "mode=ro", "file:///C:/Users/runner/AppData/ledger.db?mode=ro"},
		{"C:/Users/test/my ledger.db", "mode=ro", "file:///C:/Users/test/my%20ledger.db?mode=ro"},
	}
	for _, tc := range cases {
		if got := sqliteFileURI(tc.path, tc.query); got != tc.want {
			t.Fatalf("sqliteFileURI(%q, %q) = %q, want %q", tc.path, tc.query, got, tc.want)
		}
	}
}
