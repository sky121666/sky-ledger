package ledger

import "testing"

func TestSharingRejectsMalformedBackup(t *testing.T) {
	f := newRecurringFixture(t)
	tx := f.call("POST", "/transactions", ruleJSON{"type": "expense", "amount_cents": 100, "account_id": 1, "occurred_on": "2026-10-12"}, 201)
	f.call("PUT", "/transactions/1/sharing", ruleJSON{"base_updated_at": tx["updated_at"], "base_refunded_cents": 0,
		"mode": "equal", "participants": []ruleJSON{{"name": "甲"}, {"name": "乙"}}}, 200)
	if err := ValidateSharingBackup(f.d.RO); err != nil {
		t.Fatal(err)
	}
	for _, bad := range []string{`null`, `[]`, `[{"name":"甲","amount_cents":66}]`, `[{"name":"甲","amount_cents":33},{"name":"甲","amount_cents":33}]`} {
		if _, err := f.d.RW.Exec("update share_plans set participants_json=?", bad); err != nil {
			t.Fatal(err)
		}
		if err := ValidateSharingBackup(f.d.RO); err == nil {
			t.Fatal("accepted", bad)
		}
	}
}
