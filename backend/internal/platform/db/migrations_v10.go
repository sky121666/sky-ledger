package db

import "crypto/rand"

var syncUIDTables = []string{"accounts", "categories", "tags", "budgets"}

// sync_meta and sync_changes are local per-database sync state, never copied
// from business archives or SQLite-to-PostgreSQL migrations.
func applySQLiteV10(tx *Tx) error {
	stmts := []string{
		`CREATE TABLE IF NOT EXISTS sync_meta(
			id INTEGER PRIMARY KEY CHECK(id=1),
			book_epoch TEXT NOT NULL CHECK(length(book_epoch)>0)
		) STRICT`,
		`CREATE TABLE IF NOT EXISTS sync_changes(
			seq INTEGER PRIMARY KEY AUTOINCREMENT,
			entity_type TEXT NOT NULL,
			entity_id INTEGER NOT NULL,
			client_key TEXT NOT NULL DEFAULT '',
			op TEXT NOT NULL CHECK(op IN ('upsert','delete')),
			payload_json TEXT NOT NULL DEFAULT '{}',
			updated_at TEXT NOT NULL,
			actor_device_id TEXT NOT NULL DEFAULT ''
		) STRICT`,
		`CREATE INDEX IF NOT EXISTS sync_changes_entity_idx ON sync_changes(entity_type,entity_id)`,
	}
	for _, stmt := range stmts {
		if _, err := tx.Exec(stmt); err != nil {
			return err
		}
	}
	if _, err := tx.Exec("INSERT INTO sync_meta(id,book_epoch) VALUES(1,?) ON CONFLICT (id) DO NOTHING", rand.Text()); err != nil {
		return err
	}
	for _, table := range syncUIDTables {
		if err := ensureSQLiteColumn(tx, table, "sync_uid", "TEXT NOT NULL DEFAULT ''"); err != nil {
			return err
		}
	}
	if err := backfillSyncUIDTables(tx, syncUIDTables); err != nil {
		return err
	}
	for _, table := range syncUIDTables {
		if _, err := tx.Exec("CREATE UNIQUE INDEX IF NOT EXISTS " + table + "_sync_uid_idx ON " + table + "(sync_uid) WHERE sync_uid<>''"); err != nil {
			return err
		}
	}
	return nil
}

func applyPostgresV10(tx *Tx) error {
	stmts := []string{
		`CREATE TABLE IF NOT EXISTS sync_meta(
			id INTEGER PRIMARY KEY CHECK(id=1),
			book_epoch TEXT NOT NULL CHECK(length(book_epoch)>0)
		)`,
		`CREATE TABLE IF NOT EXISTS sync_changes(
			seq BIGSERIAL PRIMARY KEY,
			entity_type TEXT NOT NULL,
			entity_id BIGINT NOT NULL,
			client_key TEXT NOT NULL DEFAULT '',
			op TEXT NOT NULL CHECK(op IN ('upsert','delete')),
			payload_json TEXT NOT NULL DEFAULT '{}',
			updated_at TEXT NOT NULL,
			actor_device_id TEXT NOT NULL DEFAULT ''
		)`,
		`CREATE INDEX IF NOT EXISTS sync_changes_entity_idx ON sync_changes(entity_type,entity_id)`,
	}
	for _, stmt := range stmts {
		if _, err := tx.Exec(stmt); err != nil {
			return err
		}
	}
	if _, err := tx.Exec("INSERT INTO sync_meta(id,book_epoch) VALUES(1,?) ON CONFLICT (id) DO NOTHING", rand.Text()); err != nil {
		return err
	}
	for _, table := range syncUIDTables {
		if _, err := tx.Exec("ALTER TABLE " + table + " ADD COLUMN IF NOT EXISTS sync_uid TEXT NOT NULL DEFAULT ''"); err != nil {
			return err
		}
	}
	if err := backfillSyncUIDTables(tx, syncUIDTables); err != nil {
		return err
	}
	for _, table := range syncUIDTables {
		if _, err := tx.Exec("CREATE UNIQUE INDEX IF NOT EXISTS " + table + "_sync_uid_idx ON " + table + "(sync_uid) WHERE sync_uid<>''"); err != nil {
			return err
		}
	}
	return nil
}
