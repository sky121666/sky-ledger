package db

func init() { registerV8("sharing", applySharingV8, "+share_plans", "+share_receipts") }

func applySharingV8(tx *Tx) error {
	for _, stmt := range []string{
		`CREATE TABLE IF NOT EXISTS share_plans (
			id ` + V8ID(tx) + `,
			transaction_id BIGINT NOT NULL UNIQUE REFERENCES transactions(id) ON DELETE RESTRICT,
			mode TEXT NOT NULL CHECK(mode IN ('reimbursement','advance','equal','custom')),
			basis_cents BIGINT NOT NULL CHECK(basis_cents>0),
			expected_cents BIGINT NOT NULL CHECK(expected_cents>0 AND expected_cents<=basis_cents),
			participants_json TEXT NOT NULL)`,
		`CREATE TABLE IF NOT EXISTS share_receipts (
			id ` + V8ID(tx) + `,
			plan_id BIGINT NOT NULL REFERENCES share_plans(id) ON DELETE CASCADE,
			refund_id BIGINT NOT NULL UNIQUE REFERENCES transactions(id) ON DELETE RESTRICT,
			name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 40))`,
		`CREATE INDEX IF NOT EXISTS share_receipts_by_plan ON share_receipts(plan_id)`,
	} {
		if _, err := tx.Exec(stmt); err != nil {
			return err
		}
	}
	return nil
}
