package db

func init() { registerV8("rules", applyRulesV8, "+category_rules") }

func applyRulesV8(tx *Tx) error {
	_, err := tx.Exec(`CREATE TABLE IF NOT EXISTS category_rules(
		id ` + V8ID(tx) + `,
		field TEXT NOT NULL CHECK(field IN ('merchant','description')),
		mode TEXT NOT NULL CHECK(mode IN ('exact','contains')),
		pattern TEXT NOT NULL CHECK(length(pattern) BETWEEN 1 AND 120),
		type TEXT NOT NULL CHECK(type IN ('expense','income')),
		category_id BIGINT NOT NULL REFERENCES categories(id),
		priority INTEGER NOT NULL CHECK(priority BETWEEN 1 AND 9999),
		enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
		updated_at TEXT NOT NULL)`)
	return err
}
