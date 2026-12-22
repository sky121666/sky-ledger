package db

func init() { registerV8("cards", applyCardsV8, "card_settings") }

func applyCardsV8(tx *Tx) error {
	_, err := tx.Exec(`CREATE TABLE IF NOT EXISTS card_settings(
		id BIGINT PRIMARY KEY NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
		statement_day INTEGER NOT NULL CHECK(statement_day BETWEEN 1 AND 31),
		due_day INTEGER NOT NULL CHECK(due_day BETWEEN 1 AND 31),
		minimum_bps INTEGER NOT NULL CHECK(minimum_bps BETWEEN 0 AND 10000),
		minimum_floor_cents BIGINT NOT NULL CHECK(minimum_floor_cents>=0),
		opening_cents BIGINT NOT NULL CHECK(opening_cents>=0),
		manual_minimum_cents BIGINT NOT NULL CHECK(manual_minimum_cents>=0),
		manual_statement_on TEXT NOT NULL,
		version BIGINT NOT NULL CHECK(version>0),
		CHECK(minimum_bps>0 OR minimum_floor_cents>0),
		CHECK((manual_statement_on='' AND manual_minimum_cents=0) OR length(manual_statement_on)=10))`)
	return err
}
