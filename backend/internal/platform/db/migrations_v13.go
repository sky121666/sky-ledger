package db

func applySQLiteV13(tx *Tx) error {
	return ensureSQLiteColumn(tx, "providers", "is_vision", "INTEGER NOT NULL DEFAULT 0")
}

func applyPostgresV13(tx *Tx) error {
	_, err := tx.Exec("ALTER TABLE providers ADD COLUMN IF NOT EXISTS is_vision INTEGER NOT NULL DEFAULT 0")
	return err
}
