package db

func applySQLiteV5(tx *Tx) error {
	if err := ensureSQLiteColumn(tx, "transactions", "exclude_from_stats", "INTEGER NOT NULL DEFAULT 0"); err != nil {
		return err
	}
	if err := ensureSQLiteColumn(tx, "transactions", "refund_of_id", "INTEGER REFERENCES transactions(id) ON DELETE SET NULL"); err != nil {
		return err
	}
	_, err := tx.Exec(`CREATE INDEX IF NOT EXISTS tx_refund_of ON transactions(refund_of_id) WHERE refund_of_id IS NOT NULL;`)
	return err
}

func applyPostgresV5(tx *Tx) error {
	stmts := []string{
		`ALTER TABLE transactions ADD COLUMN IF NOT EXISTS exclude_from_stats INTEGER NOT NULL DEFAULT 0`,
		`ALTER TABLE transactions ADD COLUMN IF NOT EXISTS refund_of_id BIGINT REFERENCES transactions(id) ON DELETE SET NULL`,
		`CREATE INDEX IF NOT EXISTS tx_refund_of ON transactions(refund_of_id) WHERE refund_of_id IS NOT NULL`,
	}
	for _, stmt := range stmts {
		if _, err := tx.Exec(stmt); err != nil {
			return err
		}
	}
	return nil
}
