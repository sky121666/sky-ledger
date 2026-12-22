package db

func init() {
	registerV8("plans", applyPlansV8, "+budget_rollovers", "+savings_goals", "+savings_entries", "+subscriptions")
}

func applyPlansV8(tx *Tx) error {
	id := "id " + V8ID(tx)
	for _, statement := range []string{
		// Keep the receipt even after the user edits or deletes either budget.
		// Scope 0 denotes the monthly total, all other scopes are historical category IDs.
		`CREATE TABLE IF NOT EXISTS budget_rollovers(` + id + `,
			source_month TEXT NOT NULL, scope BIGINT NOT NULL CHECK(scope>=0),
			limit_cents BIGINT NOT NULL CHECK(limit_cents BETWEEN 1 AND 9007199254740991),
			spent_cents BIGINT NOT NULL CHECK(spent_cents>=0 AND spent_cents<limit_cents),
			before_cents BIGINT NOT NULL CHECK(before_cents BETWEEN 0 AND 9007199254740991),
			amount_cents BIGINT NOT NULL CHECK(amount_cents=limit_cents-spent_cents AND amount_cents<=9007199254740991-before_cents),
			created_at TEXT NOT NULL, UNIQUE(source_month,scope))`,
		`CREATE TABLE IF NOT EXISTS savings_goals(` + id + `,
			client_key TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
			target_cents BIGINT NOT NULL CHECK(target_cents BETWEEN 1 AND 9007199254740991),
			due_on TEXT NOT NULL, version BIGINT NOT NULL CHECK(version BETWEEN 1 AND 9007199254740991))`,
		`CREATE TABLE IF NOT EXISTS savings_entries(` + id + `,
			goal_id BIGINT NOT NULL REFERENCES savings_goals(id), client_key TEXT NOT NULL UNIQUE,
			amount_cents BIGINT NOT NULL CHECK(amount_cents BETWEEN 1 AND 9007199254740991),
			occurred_on TEXT NOT NULL, note TEXT NOT NULL, revoked INTEGER NOT NULL CHECK(revoked IN (0,1)))`,
		`CREATE INDEX IF NOT EXISTS savings_entries_goal ON savings_entries(goal_id,id)`,
		`CREATE TABLE IF NOT EXISTS subscriptions(` + id + `,
			client_key TEXT NOT NULL UNIQUE, name TEXT NOT NULL, name_key TEXT NOT NULL,
			amount_cents BIGINT NOT NULL CHECK(amount_cents BETWEEN 1 AND 9007199254740991),
			frequency TEXT NOT NULL CHECK(frequency IN ('weekly','monthly','yearly')),
			anchor_on TEXT NOT NULL, reminder_days INTEGER NOT NULL CHECK(reminder_days BETWEEN 0 AND 30),
			status TEXT NOT NULL CHECK(status IN ('active','paused','cancelled')),
			version BIGINT NOT NULL CHECK(version BETWEEN 1 AND 9007199254740991))`,
		`CREATE UNIQUE INDEX IF NOT EXISTS subscriptions_live_name ON subscriptions(name_key) WHERE status<>'cancelled'`,
	} {
		if _, err := tx.Exec(statement); err != nil {
			return err
		}
	}
	return nil
}
