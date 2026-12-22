package db

func init() { registerV8("bank", applyBankV8, "+bank_reports", "+bank_links") }

func applyBankV8(tx *Tx) error {
	// Keep immutable audit snapshots and link history even when an
	// explicitly released transaction is subsequently edited or deleted.
	for _, stmt := range []string{
		`CREATE TABLE IF NOT EXISTS bank_reports(
			id ` + V8ID(tx) + `, account_id BIGINT NOT NULL CHECK(account_id>0),
			account_name TEXT NOT NULL, start_on TEXT NOT NULL, end_on TEXT NOT NULL,
			closing_cents BIGINT NOT NULL, ledger_cents BIGINT NOT NULL, difference_cents BIGINT NOT NULL,
			imported INTEGER NOT NULL CHECK(imported>=0), created_at TEXT NOT NULL,
			details TEXT NOT NULL, CHECK(start_on<=end_on), UNIQUE(id,account_id))`,
		`CREATE INDEX IF NOT EXISTS bank_report_account ON bank_reports(account_id,id)`,
		`CREATE TABLE IF NOT EXISTS bank_links(
			id ` + V8ID(tx) + `, report_id BIGINT NOT NULL, account_id BIGINT NOT NULL,
			row_key TEXT NOT NULL CHECK(length(row_key)=64), transaction_id BIGINT NOT NULL CHECK(transaction_id>0),
			released_at TEXT NOT NULL DEFAULT '',
			FOREIGN KEY(report_id,account_id) REFERENCES bank_reports(id,account_id) ON DELETE CASCADE,
			UNIQUE(report_id,transaction_id))`,
		`CREATE UNIQUE INDEX IF NOT EXISTS bank_row_active ON bank_links(account_id,row_key) WHERE released_at=''`,
		`CREATE UNIQUE INDEX IF NOT EXISTS bank_tx_active ON bank_links(account_id,transaction_id) WHERE released_at=''`,
		`CREATE INDEX IF NOT EXISTS bank_tx_guard ON bank_links(transaction_id) WHERE released_at=''`,
	} {
		if _, err := tx.Exec(stmt); err != nil {
			return err
		}
	}
	return nil
}
