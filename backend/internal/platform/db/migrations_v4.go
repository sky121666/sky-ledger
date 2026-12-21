package db

func applySQLiteV4(tx *Tx) error {
	if err := ensureSQLiteColumn(tx, "transactions", "external_source", "TEXT NOT NULL DEFAULT ''"); err != nil {
		return err
	}
	_, err := tx.Exec(`DROP INDEX IF EXISTS tx_external_ref;
CREATE UNIQUE INDEX IF NOT EXISTS tx_external_ref ON transactions(external_source,external_ref) WHERE external_ref<>'';
CREATE TABLE IF NOT EXISTS sync_operations(
  op_id TEXT PRIMARY KEY,
  request_hash TEXT NOT NULL,
  result TEXT NOT NULL,
  created_at TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS sync_operations_created_at ON sync_operations(created_at);`)
	return err
}

func applyPostgresV4(tx *Tx) error {
	stmts := []string{
		`ALTER TABLE transactions ADD COLUMN IF NOT EXISTS external_source TEXT NOT NULL DEFAULT ''`,
		`DROP INDEX IF EXISTS tx_external_ref`,
		`CREATE UNIQUE INDEX IF NOT EXISTS tx_external_ref ON transactions(external_source,external_ref) WHERE external_ref<>''`,
		`CREATE TABLE IF NOT EXISTS sync_operations(
  op_id TEXT PRIMARY KEY,
  request_hash TEXT NOT NULL,
  result TEXT NOT NULL,
  created_at TEXT NOT NULL
)`,
		`CREATE INDEX IF NOT EXISTS sync_operations_created_at ON sync_operations(created_at)`,
	}
	for _, stmt := range stmts {
		if _, err := tx.Exec(stmt); err != nil {
			return err
		}
	}
	return nil
}
