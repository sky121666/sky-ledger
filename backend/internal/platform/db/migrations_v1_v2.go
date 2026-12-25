package db

import (
	"fmt"
	"strings"
)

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
