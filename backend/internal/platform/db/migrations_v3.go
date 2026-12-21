package db

func applySQLiteV3(tx *Tx) error {
	if err := ensureSQLiteColumn(tx, "transactions", "client_key", "TEXT NOT NULL DEFAULT ''"); err != nil {
		return err
	}
	if err := ensureSQLiteColumn(tx, "transactions", "external_ref", "TEXT NOT NULL DEFAULT ''"); err != nil {
		return err
	}
	if err := ensureSQLiteColumn(tx, "transactions", "suspect_of_id", "INTEGER REFERENCES transactions(id) ON DELETE SET NULL"); err != nil {
		return err
	}
	_, err := tx.Exec(`CREATE UNIQUE INDEX IF NOT EXISTS tx_client_key ON transactions(client_key) WHERE client_key<>'';
CREATE UNIQUE INDEX IF NOT EXISTS tx_external_ref ON transactions(external_ref) WHERE external_ref<>'';
CREATE INDEX IF NOT EXISTS tx_suspect ON transactions(suspect_of_id) WHERE suspect_of_id IS NOT NULL;`)
	return err
}

func applyPostgresV3(tx *Tx) error {
	stmts := []string{
		`ALTER TABLE transactions ADD COLUMN IF NOT EXISTS client_key TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE transactions ADD COLUMN IF NOT EXISTS external_ref TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE transactions ADD COLUMN IF NOT EXISTS suspect_of_id BIGINT REFERENCES transactions(id) ON DELETE SET NULL`,
		`CREATE UNIQUE INDEX IF NOT EXISTS tx_client_key ON transactions(client_key) WHERE client_key<>''`,
		`CREATE UNIQUE INDEX IF NOT EXISTS tx_external_ref ON transactions(external_ref) WHERE external_ref<>''`,
		`CREATE INDEX IF NOT EXISTS tx_suspect ON transactions(suspect_of_id) WHERE suspect_of_id IS NOT NULL`,
	}
	for _, stmt := range stmts {
		if _, err := tx.Exec(stmt); err != nil {
			return err
		}
	}
	return nil
}
