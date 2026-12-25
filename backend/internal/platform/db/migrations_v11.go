package db

var syncUIDTablesV11 = []string{
	"recurring",
	"templates",
	"category_rules",
	"savings_goals",
	"plans",
	"lendings",
	"inventory_items",
	"share_plans",
	"card_settings",
}

func applySQLiteV11(tx *Tx) error {
	for _, table := range syncUIDTablesV11 {
		if err := ensureSQLiteColumn(tx, table, "sync_uid", "TEXT NOT NULL DEFAULT ''"); err != nil {
			return err
		}
	}
	if err := backfillSyncUIDTables(tx, syncUIDTablesV11); err != nil {
		return err
	}
	for _, table := range syncUIDTablesV11 {
		if _, err := tx.Exec("CREATE UNIQUE INDEX IF NOT EXISTS " + table + "_sync_uid_idx ON " + table + "(sync_uid) WHERE sync_uid<>''"); err != nil {
			return err
		}
	}
	return nil
}

func applyPostgresV11(tx *Tx) error {
	for _, table := range syncUIDTablesV11 {
		if _, err := tx.Exec("ALTER TABLE " + table + " ADD COLUMN IF NOT EXISTS sync_uid TEXT NOT NULL DEFAULT ''"); err != nil {
			return err
		}
	}
	if err := backfillSyncUIDTables(tx, syncUIDTablesV11); err != nil {
		return err
	}
	for _, table := range syncUIDTablesV11 {
		if _, err := tx.Exec("CREATE UNIQUE INDEX IF NOT EXISTS " + table + "_sync_uid_idx ON " + table + "(sync_uid) WHERE sync_uid<>''"); err != nil {
			return err
		}
	}
	return nil
}
