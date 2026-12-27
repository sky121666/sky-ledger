package db

func applySQLiteV12(tx *Tx) error {
	for _, table := range []string{"categories", "tags"} {
		if err := ensureSQLiteColumn(tx, table, "color", "TEXT NOT NULL DEFAULT ''"); err != nil {
			return err
		}
	}
	return nil
}

func applyPostgresV12(tx *Tx) error {
	for _, table := range []string{"categories", "tags"} {
		if _, err := tx.Exec("ALTER TABLE " + table + " ADD COLUMN IF NOT EXISTS color TEXT NOT NULL DEFAULT ''"); err != nil {
			return err
		}
	}
	return nil
}
