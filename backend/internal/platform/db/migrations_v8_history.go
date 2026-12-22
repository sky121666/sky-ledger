package db

func init() {
	registerV8("history", applyHistoryV8, "+transaction_history")
}

// A deleted transaction has no parent row. Its id remains reserved until clear.
func applyHistoryV8(tx *Tx) error {
	for _, stmt := range []string{
		`CREATE TABLE IF NOT EXISTS transaction_history(
 id ` + V8ID(tx) + `,
 transaction_id BIGINT NOT NULL CHECK(transaction_id>0),
 action TEXT NOT NULL CHECK(action IN ('create','update','rollback','delete','restore','merge','undo')),
 before_json TEXT NOT NULL,
 after_json TEXT NOT NULL,
 recorded_at TEXT NOT NULL,
 expires_at TEXT NOT NULL,
 claims_digest TEXT NOT NULL,
 CHECK((action IN ('delete','merge','undo'))=(expires_at<>'')))`,
		"CREATE INDEX IF NOT EXISTS history_versions ON transaction_history(transaction_id,id DESC)",
		"CREATE INDEX IF NOT EXISTS history_expiry ON transaction_history(expires_at) WHERE expires_at<>''",
	} {
		if _, e := tx.Exec(stmt); e != nil {
			return e
		}
	}
	return nil
}
