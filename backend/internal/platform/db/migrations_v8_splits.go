package db

func init() { registerV8("splits", applySplitsV8, "+transaction_splits") }

func applySplitsV8(tx *Tx) error {
	_, err := tx.Exec(`CREATE TABLE IF NOT EXISTS transaction_splits (
		id ` + V8ID(tx) + `,
		transaction_id BIGINT NOT NULL REFERENCES transactions(id) ON DELETE RESTRICT,
		category_id BIGINT NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
		amount_cents BIGINT NOT NULL CHECK(amount_cents > 0),
		UNIQUE(transaction_id, category_id))`)
	return err
}
