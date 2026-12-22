package db

func init() {
	registerV8("assets", applyAssetsV8, "+asset_rates", "+asset_fx", "+asset_events")
}

func applyAssetsV8(tx *Tx) error {
	// FX entries own a copy of the quote. Editing or removing the quote cannot
	// change the historical price or invalidate an older backup.
	quote := `currency TEXT NOT NULL, rate_e8 BIGINT NOT NULL CHECK(rate_e8>0),
		rate_on TEXT NOT NULL, source TEXT NOT NULL`
	links := `account_id BIGINT NOT NULL REFERENCES accounts(id),
		cash_account_id BIGINT REFERENCES accounts(id),
		adjustment_id BIGINT UNIQUE REFERENCES account_logs(id),
		occurred_on TEXT NOT NULL, created_at TEXT NOT NULL`
	for _, stmt := range []string{
		`CREATE TABLE IF NOT EXISTS asset_rates(id ` + V8ID(tx) + `, ` + quote + `,
			version BIGINT NOT NULL CHECK(version>0), UNIQUE(currency, rate_on, source))`,
		`CREATE TABLE IF NOT EXISTS asset_fx(id ` + V8ID(tx) + `, ` + links + `, ` + quote + `,
			kind TEXT NOT NULL CHECK(kind IN ('income','expense','exchange','redeem')),
			original_cents BIGINT NOT NULL CHECK(original_cents>0),
			transaction_id BIGINT NOT NULL UNIQUE REFERENCES transactions(id))`,
		`CREATE INDEX IF NOT EXISTS asset_fx_account ON asset_fx(account_id,id)`,
		`CREATE TABLE IF NOT EXISTS asset_events(id ` + V8ID(tx) + `, ` + links + `,
			kind TEXT NOT NULL CHECK(kind IN ('buy','sell','price')),
			symbol TEXT NOT NULL, quantity_micros BIGINT NOT NULL CHECK(quantity_micros>=0),
			price_cents BIGINT NOT NULL CHECK(price_cents>0),
			fee_cents BIGINT NOT NULL CHECK(fee_cents>=0),
			transaction_id BIGINT UNIQUE REFERENCES transactions(id))`,
		`CREATE INDEX IF NOT EXISTS asset_events_account ON asset_events(account_id,id)`,
	} {
		if _, e := tx.Exec(stmt); e != nil {
			return e
		}
	}
	return nil
}
