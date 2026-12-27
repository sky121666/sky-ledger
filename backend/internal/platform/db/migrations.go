package db

import (
	"fmt"
	"time"
)

// CurrentSchemaVersion is the database schema version served by /api/v1/health.
const CurrentSchemaVersion = 13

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
	{version: 10, name: "sync_changelog_and_uids", sqlite: applySQLiteV10, pg: applyPostgresV10},
	{version: 11, name: "sync_extended_domains", sqlite: applySQLiteV11, pg: applyPostgresV11},
	{version: 12, name: "catalog_colors", sqlite: applySQLiteV12, pg: applyPostgresV12},
	{version: 13, name: "ai_vision_provider_slot", sqlite: applySQLiteV13, pg: applyPostgresV13},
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
	return ensurePerfIndexes(tx)
}

func ensurePerfIndexes(tx *Tx) error {
	for _, stmt := range []string{
		`CREATE INDEX IF NOT EXISTS log_occurred_account_delta ON account_logs(occurred_on, account_id, delta_cents)`,
		`CREATE INDEX IF NOT EXISTS tx_type_amount_date ON transactions(type, amount_cents, occurred_on) WHERE suspect_of_id IS NULL`,
	} {
		if _, err := tx.Exec(stmt); err != nil {
			return err
		}
	}
	return nil
}

func postgresPerfIndexesReady(tx *Tx) bool {
	var ready bool
	err := tx.QueryRow(`SELECT to_regclass('log_occurred_account_delta') IS NOT NULL AND to_regclass('tx_type_amount_date') IS NOT NULL`).Scan(&ready)
	return err == nil && ready
}

func migratePostgres(tx *Tx) error {
	if registrationErrV8 != nil {
		return registrationErrV8
	}
	// Fast read-only path for already-migrated databases and reopened books.
	var hasMigrations bool
	if err := tx.QueryRow(`SELECT to_regclass('schema_migrations') IS NOT NULL`).Scan(&hasMigrations); err == nil && hasMigrations {
		var cur int
		if err := tx.QueryRow(`SELECT COALESCE(MAX(version),0) FROM schema_migrations`).Scan(&cur); err == nil && cur == CurrentSchemaVersion && postgresPerfIndexesReady(tx) {
			return nil
		}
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
	if err := ensurePerfIndexes(tx); err != nil {
		return err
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
