package db

// Batch snapshots are independent of live transactions, including after deletion.
const importBatchFields = `
 source TEXT NOT NULL CHECK(source IN ('wechat','alipay','sky')),
 created_at TEXT NOT NULL,
 imported INTEGER NOT NULL CHECK(imported >= 0),
 skipped INTEGER NOT NULL CHECK(skipped >= 0),
 duplicated INTEGER NOT NULL CHECK(duplicated BETWEEN 0 AND skipped),
 undone INTEGER NOT NULL DEFAULT 0 CHECK(undone BETWEEN 0 AND imported),
 details TEXT NOT NULL`

func applySQLiteV7(tx *Tx) error {
	_, err := tx.Exec(`CREATE TABLE IF NOT EXISTS import_batches(
 id INTEGER PRIMARY KEY AUTOINCREMENT,` + importBatchFields + ` CHECK(json_valid(details) AND json_type(details)='array')
 ) STRICT`)
	return err
}

func applyPostgresV7(tx *Tx) error {
	_, err := tx.Exec(`CREATE TABLE IF NOT EXISTS import_batches(
 id BIGSERIAL PRIMARY KEY,` + importBatchFields + ` CHECK(details IS JSON ARRAY)
 )`)
	return err
}
