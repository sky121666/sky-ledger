package db

import (
	"database/sql"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"
)

func TestV8RegistryOrderAndValidation(t *testing.T) {
	var r registryV8
	apply := func(*Tx) error { return nil }
	for _, f := range []featureV8{
		{"z", apply, []string{"+z_parent", "z_child"}},
		{"a", apply, []string{"!+sessions", "!keys", "+a_rows"}},
		{"m", apply, []string{"mid"}},
	} {
		if err := r.add(f); err != nil {
			t.Fatal(err)
		}
	}
	if !slices.Equal(r.all[len(tablesV7):], []string{"sessions", "keys", "a_rows", "mid", "z_parent", "z_child"}) ||
		!slices.Equal(r.serial[len(serialTablesV7):], []string{"sessions", "a_rows", "z_parent"}) ||
		!slices.Equal(r.business, []string{"a_rows", "mid", "z_parent", "z_child"}) {
		t.Fatalf("unexpected V8 catalog: %+v", r)
	}
	for _, bad := range []featureV8{
		{"z", apply, nil}, {"", apply, nil}, {"b", nil, nil},
		{"b", apply, []string{"accounts"}}, {"b", apply, []string{"+keys"}},
		{"b", apply, []string{"!same", "same"}}, {"b", apply, []string{"+!wrong"}},
		{"b", apply, []string{"a,b"}}, {"b", apply, []string{strings.Repeat("x", 64)}},
		{"b", apply, []string{"schema_migrations"}}, {"b", apply, []string{"sqlite_sequence"}},
	} {
		if err := r.add(bad); err == nil || len(r.features) != 3 {
			t.Fatalf("bad registration changed registry: %+v", bad)
		}
	}
	if V8ID(&Tx{driver: DriverPostgres}) != "BIGSERIAL PRIMARY KEY" || V8ID(&Tx{driver: DriverSQLite}) != "INTEGER PRIMARY KEY AUTOINCREMENT" {
		t.Fatal("broken V8 id column")
	}
}

func createLegacySQLite(t *testing.T, path string, version int) {
	t.Helper()
	raw, err := sql.Open("sqlite", path+"?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatal(err)
	}
	defer raw.Close()
	d := DB{RW: &Conn{DB: raw, driver: DriverSQLite}}
	err = d.WithTx(t.Context(), func(tx *Tx) error {
		for _, m := range schemaMigrations {
			if m.version > version {
				break
			}
			if err := m.sqlite(tx); err != nil {
				return err
			}
		}
		// Incomplete migration journal from a legacy installation.
		_, err := tx.Exec(`CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL) STRICT;
INSERT INTO schema_migrations VALUES(1,'initial_schema','2024-01-01T00:00:00Z');
INSERT INTO accounts(name,type,initial_balance_cents,balance_cents) VALUES('旧账户','bank',1850,1850);
INSERT INTO requests(key,response) VALUES('bill:wx:old','{"dedup":"manual"}');`)
		if err != nil {
			return err
		}
		_, err = tx.Exec("pragma user_version=" + strconv.Itoa(version))
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
}

func TestSQLiteV7UpgradeRollbackAndReopen(t *testing.T) {
	p := filepath.Join(t.TempDir(), "v7.db")
	createLegacySQLite(t, p, 7)
	raw, err := sql.Open("sqlite", p)
	if err != nil {
		t.Fatal(err)
	}
	defer raw.Close()
	// The conflicting legacy object causes the history index DDL to fail after
	// earlier groups have run. The old database must remain entirely usable.
	_, err = raw.Exec(`insert into import_batches(id,source,created_at,imported,skipped,duplicated,details)
		values(19,'sky','2026-01-01T00:00:00Z',0,0,0,'[]');
		create table transaction_history(id integer primary key)`)
	if err != nil {
		t.Fatal(err)
	}
	if d, err := Open(p); err == nil || !strings.Contains(err.Error(), "v8 (ledger_extensions): history") {
		if d != nil {
			d.Close()
		}
		t.Fatalf("unexpected migration result: %v", err)
	}
	var ok bool
	err = raw.QueryRow(`select (select user_version from pragma_user_version)=7 and
		(select count(*) from schema_migrations)=1 and
		not exists(select 1 from sqlite_master where name='bank_reports')`).Scan(&ok)
	if err != nil || !ok {
		t.Fatalf("partial migration left behind: ok=%v err=%v", ok, err)
	}
	if _, err = raw.Exec("drop table transaction_history"); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		d, err := Open(p)
		if err != nil {
			t.Fatal(err)
		}
		err = d.RO.QueryRow(`select (select user_version from pragma_user_version)=13 and
			(select count(*) from schema_migrations)=13 and
			(select applied_at from schema_migrations where version=1)='2024-01-01T00:00:00Z' and
			(select name from schema_migrations where version=8)='ledger_extensions' and (select name from schema_migrations where version=9)='import_revision' and
			(select name from schema_migrations where version=10)='sync_changelog_and_uids' and
			(select name from schema_migrations where version=11)='sync_extended_domains' and
			(select name from schema_migrations where version=12)='catalog_colors' and
			(select name from schema_migrations where version=13)='ai_vision_provider_slot' and
			(select details from import_batches where id=19)='[]' and
			(select balance_cents from accounts where name='旧账户')=1850`).Scan(&ok)
		d.Close()
		if err != nil || !ok {
			t.Fatalf("v7 upgrade mismatch: ok=%v err=%v", ok, err)
		}
	}
}

func TestV8CatalogCoversEverySQLiteTable(t *testing.T) {
	d, err := Open(filepath.Join(t.TempDir(), "catalog.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer d.Close()
	type definition struct {
		Name string `json:"name"`
		SQL  string `json:"sql"`
	}
	defs, err := Select[definition](d.RO, `select name,sql from sqlite_schema where type='table'
		and name not like 'sqlite_%' and name <> 'schema_migrations' order by name`)
	if err != nil {
		t.Fatal(err)
	}
	all := append(slices.Clone(AllTables), "ledger_import_meta", "sync_changes", "sync_meta")
	slices.Sort(all)
	if len(all) != len(defs) {
		t.Fatalf("catalog has %d tables, database has %d", len(all), len(defs))
	}
	for i, def := range defs {
		serial := strings.Contains(strings.ToUpper(def.SQL), "AUTOINCREMENT") || def.Name == "requests"
		if def.Name != all[i] || (def.Name != "sync_changes" && serial != slices.Contains(SerialTables, def.Name)) {
			t.Errorf("table %q serial=%v, registered %q", def.Name, serial, all[i])
		}
	}
	if TruncateAllPostgresSQL() != "TRUNCATE "+strings.Join(AllTables, ",")+" RESTART IDENTITY CASCADE" {
		t.Fatal("PG cleanup diverged from the full table list")
	}
	for i, table := range AllTables {
		var bad int
		err := d.RO.QueryRow(`select count(*) from pragma_foreign_key_list(?) where "table"<>? and
			instr(?, ',' || "table" || ',')=0`, table, table, ","+strings.Join(AllTables[:i], ",")+",").Scan(&bad)
		if err != nil || bad != 0 {
			t.Errorf("out-of-order dependencies in %s: %d / %v", table, bad, err)
		}
	}
	business := BusinessTablesV8()
	for _, name := range []string{"users", "books", "book_members", "auth_sessions", "import_batches"} {
		if slices.Contains(business, name) {
			t.Errorf("%s unexpectedly exposed to V8 business backup", name)
		}
	}
	if !slices.Contains(business, "transaction_history") {
		t.Fatal("missing history")
	}
	business[0] = "changed"
	if BusinessTablesV8()[0] == "changed" {
		t.Fatal("caller mutated the catalog")
	}
}

func TestPostgresV8CatalogAndCleanupWhenConfigured(t *testing.T) {
	dsn := os.Getenv("LEDGER_TEST_POSTGRES_DSN")
	if dsn == "" {
		t.Skip("LEDGER_TEST_POSTGRES_DSN is not configured")
	}
	d, err := OpenWithOptions(Options{Driver: DriverPostgres, DSN: dsn})
	if err != nil {
		t.Fatal(err)
	}
	defer d.Close()
	tx, err := d.RW.BeginTx(t.Context(), nil)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	if _, err := tx.Exec(TruncateAllPostgresSQL()); err != nil {
		t.Fatal(err)
	}
	var ok bool
	err = tx.QueryRow(`select (select version from ledger_schema_meta)=13 and
		(select name from schema_migrations where version=8)='ledger_extensions' and (select name from schema_migrations where version=9)='import_revision' and
		(select name from schema_migrations where version=10)='sync_changelog_and_uids' and (select name from schema_migrations where version=11)='sync_extended_domains' and
		(select name from schema_migrations where version=12)='catalog_colors' and (select name from schema_migrations where version=13)='ai_vision_provider_slot' and
		(select count(*) from schema_migrations)=13`).Scan(&ok)
	if err != nil || !ok {
		t.Fatalf("migration history mismatch: %v / %v", ok, err)
	}
	for _, table := range AllTables {
		var n int
		if err := tx.QueryRow("select count(*) from " + table).Scan(&n); err != nil || n != 0 {
			t.Errorf("%s after truncate: n=%d err=%v", table, n, err)
		}
		var serial bool
		if err := tx.QueryRow(`select exists(select 1 from information_schema.columns
			where table_schema=current_schema() and table_name=? and column_name='id' and column_default like 'nextval%')`, table).Scan(&serial); err != nil || serial != slices.Contains(SerialTables, table) {
			t.Errorf("serial metadata mismatch for %s: %v / %v", table, serial, err)
		}
	}
	if _, err := tx.Exec("alter sequence auth_sessions_id_seq restart with 74"); err != nil {
		t.Fatal(err)
	}
	if err := ResetBusinessSequences(tx, AllTables); err != nil {
		t.Fatal(err)
	}
	var next int
	if err := tx.QueryRow("select nextval('auth_sessions_id_seq')").Scan(&next); err != nil || next != 74 {
		t.Fatalf("private sequence touched by restore: %d / %v", next, err)
	}
	checkHistoricalIDs(t, tx)
	checkPostgresLegacyUpgrade(t, tx)
}

func checkPostgresLegacyUpgrade(t *testing.T, tx *Tx) {
	t.Helper()
	// This schema and all changes to the test database are rolled back by the
	// caller. Use the original metadata shape, before the id column existed.
	if _, err := tx.Exec("create schema core_legacy_v7; set local search_path to core_legacy_v7"); err != nil {
		t.Fatal(err)
	}
	for _, m := range schemaMigrations {
		if m.version > 7 {
			break
		}
		if err := m.pg(tx); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := tx.Exec(`create table ledger_schema_meta(version integer not null);
		insert into ledger_schema_meta values(7);
		insert into import_batches(id,source,created_at,imported,skipped,duplicated,details)
			values(37,'sky','2026-01-01T00:00:00Z',0,0,0,'[]')`); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if err := migratePostgres(tx); err != nil {
			t.Fatal(err)
		}
		var ok bool
		err := tx.QueryRow(`select (select version from ledger_schema_meta)=13
			and (select count(*) from schema_migrations)=13
			and (select name from schema_migrations where version=8)='ledger_extensions' and (select name from schema_migrations where version=9)='import_revision'
			and (select name from schema_migrations where version=10)='sync_changelog_and_uids' and (select name from schema_migrations where version=11)='sync_extended_domains'
			and (select name from schema_migrations where version=12)='catalog_colors' and (select name from schema_migrations where version=13)='ai_vision_provider_slot'
			and (select id from import_batches)=37
			and not exists(select 1 from transaction_history)`).Scan(&ok)
		if err != nil || !ok {
			t.Fatalf("legacy PostgreSQL upgrade mismatch: %v / %v", ok, err)
		}
	}
}
