package db

import (
	"fmt"
	"strings"
	"time"
)

// CurrentSchemaVersion is the database schema version served by /api/v1/health.
const CurrentSchemaVersion = 9

const postgresAdvisoryLockID = 7283910451

type migration struct {
	version int
	name    string
	sqlite  func(*Tx) error
	pg      func(*Tx) error
}

var schemaMigrations = []migration{
	{version: 1, name: "initial_schema", sqlite: applySQLiteV1, pg: applyPostgresV1},
	{version: 2, name: "json_checks_and_notification_job_status", sqlite: applySQLiteV2, pg: applyPostgresV2},
	{version: 3, name: "offline_sync_and_dedupe", sqlite: applySQLiteV3, pg: applyPostgresV3},
	{version: 4, name: "sync_operation_idempotency_and_external_source", sqlite: applySQLiteV4, pg: applyPostgresV4},
	{version: 5, name: "refund_offset_and_exclude_from_stats", sqlite: applySQLiteV5, pg: applyPostgresV5},
	{version: 6, name: "duplicate_ignore_rules", sqlite: applySQLiteV6, pg: applyPostgresV6},
	{version: 7, name: "import_batches", sqlite: applySQLiteV7, pg: applyPostgresV7},
	{version: 8, name: "ledger_extensions", sqlite: applyV8, pg: applyV8},
	{version: 9, name: "import_revision", sqlite: applyV9, pg: applyV9},
}

// SchemaVersion reads the live database schema version without exposing dialect specifics to modules.
func SchemaVersion(q Query) (int, error) {
	if IsPostgres(q) {
		var version int
		err := q.QueryRow(`SELECT COALESCE(MAX(version),0) FROM schema_migrations`).Scan(&version)
		return version, err
	}
	var version int
	err := q.QueryRow("pragma user_version").Scan(&version)
	return version, err
}

func migrateSQLite(tx *Tx) error {
	if registrationErrV8 != nil {
		return registrationErrV8
	}
	var version int
	if err := tx.QueryRow("pragma user_version").Scan(&version); err != nil {
		return err
	}
	if version > CurrentSchemaVersion {
		return fmt.Errorf("unsupported SQLite schema version %d (max %d)", version, CurrentSchemaVersion)
	}
	if _, err := tx.Exec(`CREATE TABLE IF NOT EXISTS schema_migrations(version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL) STRICT;`); err != nil {
		return err
	}
	if err := backfillMigrationHistory(tx, version); err != nil {
		return err
	}
	for _, m := range schemaMigrations {
		if version >= m.version {
			continue
		}
		if err := m.sqlite(tx); err != nil {
			return fmt.Errorf("sqlite migration v%d (%s): %w", m.version, m.name, err)
		}
		if err := recordMigration(tx, m.version, m.name); err != nil {
			return err
		}
		if _, err := tx.Exec(fmt.Sprintf("pragma user_version=%d", m.version)); err != nil {
			return err
		}
		version = m.version
	}
	return nil
}

func migratePostgres(tx *Tx) error {
	if registrationErrV8 != nil {
		return registrationErrV8
	}
	// Serialize concurrent startups before any DDL so PostgreSQL never races on pg_type creation.
	if _, err := tx.Exec(`SELECT pg_advisory_xact_lock(?)`, postgresAdvisoryLockID); err != nil {
		return err
	}
	if _, err := tx.Exec(`CREATE TABLE IF NOT EXISTS schema_migrations(version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)`); err != nil {
		return err
	}
	var version int
	if err := tx.QueryRow(`SELECT COALESCE(MAX(version),0) FROM schema_migrations`).Scan(&version); err != nil {
		return err
	}
	if version == 0 {
		var hasMeta bool
		if err := tx.QueryRow(`SELECT to_regclass('ledger_schema_meta') IS NOT NULL`).Scan(&hasMeta); err != nil {
			return err
		}
		if hasMeta {
			var metaVersion int
			if err := tx.QueryRow(`SELECT COALESCE(MAX(version),0) FROM ledger_schema_meta`).Scan(&metaVersion); err != nil {
				return err
			}
			version = metaVersion
		}
	}
	if version > CurrentSchemaVersion {
		return fmt.Errorf("unsupported PostgreSQL schema version %d (max %d)", version, CurrentSchemaVersion)
	}
	if err := backfillMigrationHistory(tx, version); err != nil {
		return err
	}
	for _, m := range schemaMigrations {
		if version >= m.version {
			continue
		}
		if err := m.pg(tx); err != nil {
			return fmt.Errorf("postgres migration v%d (%s): %w", m.version, m.name, err)
		}
		if err := recordMigration(tx, m.version, m.name); err != nil {
			return err
		}
		version = m.version
	}
	if _, err := tx.Exec(`CREATE TABLE IF NOT EXISTS ledger_schema_meta(id INTEGER PRIMARY KEY CHECK(id=1), version INTEGER NOT NULL)`); err != nil {
		return err
	}
	// Support legacy ledger_schema_meta tables created without id column.
	var hasID bool
	if err := tx.QueryRow(`SELECT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='ledger_schema_meta' AND column_name='id')`).Scan(&hasID); err != nil {
		return err
	}
	if hasID {
		_, err := tx.Exec(`INSERT INTO ledger_schema_meta(id,version) VALUES(1,?) ON CONFLICT (id) DO UPDATE SET version=EXCLUDED.version`, CurrentSchemaVersion)
		return err
	}
	if _, err := tx.Exec(`DELETE FROM ledger_schema_meta`); err != nil {
		return err
	}
	_, err := tx.Exec(`INSERT INTO ledger_schema_meta(version) VALUES(?)`, CurrentSchemaVersion)
	return err
}

// Legacy stores may only have user_version or ledger_schema_meta. Keep any
// existing migration timestamps and backfill the missing history just once.
func backfillMigrationHistory(tx *Tx, version int) error {
	if version == 0 {
		return nil
	}
	var recorded int
	if err := tx.QueryRow("select count(*) from schema_migrations where version between 1 and ?", version).Scan(&recorded); err != nil {
		return err
	}
	if recorded == version {
		return nil
	}
	for _, m := range schemaMigrations {
		if m.version > version {
			break
		}
		if err := recordMigration(tx, m.version, m.name); err != nil {
			return err
		}
	}
	return nil
}

func recordMigration(tx *Tx, version int, name string) error {
	_, err := tx.Exec(
		`INSERT INTO schema_migrations(version,name,applied_at) VALUES(?,?,?) ON CONFLICT (version) DO NOTHING`,
		version, name, time.Now().UTC().Format(time.RFC3339),
	)
	return err
}

func applySQLiteV1(tx *Tx) error {
	if _, err := tx.Exec(schema); err != nil {
		return err
	}
	return ensureSQLiteLegacyV1(tx)
}

func ensureSQLiteLegacyV1(tx *Tx) error {
	_, err := tx.Exec(`CREATE TABLE IF NOT EXISTS inventory_images(item_id INTEGER PRIMARY KEY REFERENCES inventory_items(id) ON DELETE CASCADE,mime_type TEXT NOT NULL,sha256 TEXT NOT NULL,data BLOB NOT NULL,updated_at TEXT NOT NULL) STRICT;
 CREATE TABLE IF NOT EXISTS notification_channels(id INTEGER PRIMARY KEY AUTOINCREMENT,type TEXT NOT NULL CHECK(length(type)>0),name TEXT NOT NULL,enabled INTEGER NOT NULL DEFAULT 1,events TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(events)),schedule_hour INTEGER NOT NULL DEFAULT 9,config TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(config)),last_status TEXT DEFAULT '',last_error TEXT DEFAULT '',last_sent_at TEXT DEFAULT '',created_at TEXT NOT NULL,updated_at TEXT NOT NULL) STRICT;
 CREATE TABLE IF NOT EXISTS notification_logs(id INTEGER PRIMARY KEY AUTOINCREMENT,channel_id INTEGER REFERENCES notification_channels(id) ON DELETE CASCADE,channel_name TEXT NOT NULL,channel_type TEXT NOT NULL,event TEXT NOT NULL,title TEXT NOT NULL,status TEXT NOT NULL,error TEXT DEFAULT '',latency_ms INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL) STRICT;
 CREATE TABLE IF NOT EXISTS notification_jobs(id INTEGER PRIMARY KEY AUTOINCREMENT,event_key TEXT NOT NULL UNIQUE,event TEXT NOT NULL,title TEXT NOT NULL,body TEXT NOT NULL,attempts INTEGER NOT NULL DEFAULT 0,next_attempt_at TEXT NOT NULL,last_error TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL,updated_at TEXT NOT NULL) STRICT;
 CREATE TABLE IF NOT EXISTS webhook_tokens(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT NOT NULL,token_hash TEXT NOT NULL UNIQUE,token_preview TEXT NOT NULL,default_account_id INTEGER NOT NULL DEFAULT 0,enabled INTEGER NOT NULL DEFAULT 1,last_used_at TEXT DEFAULT '',use_count INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL) STRICT;
 CREATE INDEX IF NOT EXISTS notify_log_time ON notification_logs(created_at DESC,id DESC);
 CREATE INDEX IF NOT EXISTS notify_job_due ON notification_jobs(next_attempt_at,id);
 CREATE INDEX IF NOT EXISTS plan_due ON plans(status,next_due_date);
 CREATE INDEX IF NOT EXISTS active_batch ON batches(item_id,expires_on) WHERE quantity>0 AND expires_on<>'';
 CREATE INDEX IF NOT EXISTS restock ON inventory_items(snoozed_until) WHERE needs_restock=1;
 CREATE INDEX IF NOT EXISTS account_preview ON accounts(is_archived,sort_order,id);
 CREATE INDEX IF NOT EXISTS account_totals ON accounts(is_archived,type,balance_cents);
 CREATE INDEX IF NOT EXISTS tx_account ON transactions(account_id,occurred_on);
 CREATE INDEX IF NOT EXISTS tx_category ON transactions(category_id,occurred_on);
 CREATE INDEX IF NOT EXISTS tx_type_date ON transactions(type,occurred_on);
 CREATE INDEX IF NOT EXISTS batch_item ON batches(item_id,id);
 CREATE INDEX IF NOT EXISTS record_lending ON records(lending_id,id);`)
	if err != nil {
		return err
	}
	if err = ensureProviderColumn(tx, "allow_data_upload", "INTEGER NOT NULL DEFAULT 0"); err != nil {
		return err
	}
	return ensureProviderColumn(tx, "allow_private_ip", "INTEGER NOT NULL DEFAULT 0")
}

func applySQLiteV2(tx *Tx) error {
	// Ensure legacy v1 databases also have all v1 tables/columns before applying v2 changes.
	if err := ensureSQLiteLegacyV1(tx); err != nil {
		return err
	}
	var budgetIdxSQL string
	if err := tx.QueryRow("SELECT COALESCE((SELECT sql FROM sqlite_master WHERE type='index' AND name='budget_key'), '')").Scan(&budgetIdxSQL); err != nil {
		return err
	}
	if budgetIdxSQL == "" || strings.Contains(strings.ToLower(budgetIdxSQL), "ifnull") {
		if _, err := tx.Exec("DROP INDEX IF EXISTS budget_key; CREATE UNIQUE INDEX budget_key ON budgets(month,coalesce(category_id,0));"); err != nil {
			return err
		}
	}
	var createSQL string
	if err := tx.QueryRow("SELECT sql FROM sqlite_master WHERE type='table' AND name='notification_channels'").Scan(&createSQL); err != nil {
		return err
	}
	if strings.Contains(createSQL, "'wechat_mp'") {
		if _, err := tx.Exec(`CREATE TEMP TABLE _tmp_nlogs AS SELECT id,channel_id,channel_name,channel_type,event,title,status,error,latency_ms,created_at FROM notification_logs;
DROP TABLE notification_logs;
CREATE TABLE notification_channels_new(id INTEGER PRIMARY KEY AUTOINCREMENT,type TEXT NOT NULL CHECK(length(type)>0),name TEXT NOT NULL,enabled INTEGER NOT NULL DEFAULT 1,events TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(events)),schedule_hour INTEGER NOT NULL DEFAULT 9,config TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(config)),last_status TEXT DEFAULT '',last_error TEXT DEFAULT '',last_sent_at TEXT DEFAULT '',created_at TEXT NOT NULL,updated_at TEXT NOT NULL) STRICT;
INSERT INTO notification_channels_new(id,type,name,enabled,events,schedule_hour,config,last_status,last_error,last_sent_at,created_at,updated_at) SELECT id,type,name,enabled,events,schedule_hour,config,last_status,last_error,last_sent_at,created_at,updated_at FROM notification_channels;
DROP TABLE notification_channels;
ALTER TABLE notification_channels_new RENAME TO notification_channels;
CREATE TABLE notification_logs(id INTEGER PRIMARY KEY AUTOINCREMENT,channel_id INTEGER REFERENCES notification_channels(id) ON DELETE CASCADE,channel_name TEXT NOT NULL,channel_type TEXT NOT NULL,event TEXT NOT NULL,title TEXT NOT NULL,status TEXT NOT NULL,error TEXT DEFAULT '',latency_ms INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL) STRICT;
CREATE INDEX IF NOT EXISTS notify_log_time ON notification_logs(created_at DESC,id DESC);
INSERT INTO notification_logs(id,channel_id,channel_name,channel_type,event,title,status,error,latency_ms,created_at) SELECT id,channel_id,channel_name,channel_type,event,title,status,error,latency_ms,created_at FROM _tmp_nlogs;
DROP TABLE _tmp_nlogs;`); err != nil {
			return err
		}
	}
	if err := ensureSQLiteColumn(tx, "notification_jobs", "status", "TEXT NOT NULL DEFAULT 'pending'"); err != nil {
		return err
	}
	_, err := tx.Exec(`CREATE INDEX IF NOT EXISTS notify_job_status_due ON notification_jobs(status,next_attempt_at,id);`)
	return err
}

func ensureSQLiteColumn(tx *Tx, table, name, definition string) error {
	rows, err := tx.Query("select name from pragma_table_info('"+table+"') where name=?", name)
	if err != nil {
		return err
	}
	defer rows.Close()
	if rows.Next() {
		return rows.Err()
	}
	_, err = tx.Exec("alter table " + table + " add column " + name + " " + definition)
	return err
}

func applyPostgresV1(tx *Tx) error {
	_, err := tx.Exec(schemaPostgres)
	return err
}

func applyPostgresV2(tx *Tx) error {
	if _, err := tx.Exec(`ALTER TABLE notification_jobs ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'pending'`); err != nil {
		return err
	}
	if _, err := tx.Exec(`CREATE INDEX IF NOT EXISTS notify_job_status_due ON notification_jobs(status,next_attempt_at,id)`); err != nil {
		return err
	}
	checks := []struct{ table, name, expr string }{
		{"preferences", "chk_preferences_body_json", "body IS JSON"},
		{"transactions", "chk_transactions_tags_json", "tags IS JSON"},
		{"requests", "chk_requests_response_json", "response IS JSON"},
		{"templates", "chk_templates_body_json", "body IS JSON"},
		{"recurring", "chk_recurring_body_json", "body IS JSON"},
		{"notification_channels", "chk_notification_channels_events_json", "events IS JSON"},
		{"notification_channels", "chk_notification_channels_config_json", "config IS JSON"},
	}
	for _, c := range checks {
		stmt := fmt.Sprintf(`DO $$ BEGIN
			IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='%s' AND connamespace=current_schema()::regnamespace) THEN
				ALTER TABLE %s ADD CONSTRAINT %s CHECK (%s);
			END IF;
		END $$;`, c.name, c.table, c.name, c.expr)
		if _, err := tx.Exec(stmt); err != nil {
			return err
		}
	}
	return nil
}
