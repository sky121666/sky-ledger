package db

func applySQLiteV6(tx *Tx) error {
	_, err := tx.Exec(`CREATE TABLE IF NOT EXISTS duplicate_ignore_rules (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 type TEXT NOT NULL CHECK(type IN ('expense','income','transfer')),
 account_id INTEGER NOT NULL DEFAULT 0,
 amount_cents INTEGER NOT NULL CHECK(amount_cents>0),
 remark TEXT NOT NULL DEFAULT '',
 created_at TEXT NOT NULL,
 CHECK((remark='' AND account_id>0) OR (remark<>'' AND account_id=0)),
 UNIQUE(type,account_id,amount_cents,remark)
 ) STRICT`)
	return err
}

func applyPostgresV6(tx *Tx) error {
	_, err := tx.Exec(`CREATE TABLE IF NOT EXISTS duplicate_ignore_rules (
 id BIGSERIAL PRIMARY KEY,
 type TEXT NOT NULL CHECK(type IN ('expense','income','transfer')),
 account_id BIGINT NOT NULL DEFAULT 0,
 amount_cents BIGINT NOT NULL CHECK(amount_cents>0),
 remark TEXT NOT NULL DEFAULT '',
 created_at TEXT NOT NULL,
 CHECK((remark='' AND account_id>0) OR (remark<>'' AND account_id=0)),
 UNIQUE(type,account_id,amount_cents,remark)
 )`)
	return err
}
