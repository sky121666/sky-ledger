package ledger

import (
	"math"
	"testing"
)

func TestSharingAllocationConservesCents(t *testing.T) {
	for count := int64(2); count <= 100; count++ {
		for _, basis := range []int64{count, 2*count - 1, 100, 101, math.MaxInt64} {
			parts := make([]sharePart, count-1)
			for i := range parts {
				parts[i].Name = string(rune('一' + i))
			}
			total, err := allocateShares("equal", basis, parts, false)
			if err != nil {
				t.Fatal(err)
			}
			self := basis - total
			if self != basis/count+min(int64(1), basis%count) {
				t.Fatalf("self %d/%d got %d", basis, count, self)
			}
			left := total
			for i, part := range parts {
				if part.Amount > self || part.Amount < self-1 || part.Amount <= 0 || left < part.Amount || (i > 0 && part.Amount > parts[i-1].Amount) {
					t.Fatalf("invalid allocation %d/%d: %+v", basis, count, parts)
				}
				left -= part.Amount
			}
			if left != 0 {
				t.Fatal(left)
			}
		}
	}
}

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
