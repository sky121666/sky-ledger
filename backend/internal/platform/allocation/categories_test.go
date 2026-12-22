package allocation

import (
	"math"
	"slices"
	"testing"

	"sky-ledger/internal/platform/db"
)

func TestRefundRemainders(t *testing.T) {
	var b refundBalance
	id := int64(1)
	for _, tc := range []struct {
		amount int64
		want   []int64
	}{{1, []int64{-1, 0, 0}}, {1, []int64{0, -1, 0}}, {1, []int64{0, 0, -1}}, {3, []int64{-1, -1, -1}}} {
		parts := make([]Entry, 3)
		for i := range parts {
			parts[i] = Entry{RefundOfID: &id, AmountCents: 2}
		}
		if err := b.apply(parts, tc.amount); err != nil {
			t.Fatal(err)
		}
		for i, p := range parts {
			if p.Type != "expense" || p.AmountCents != tc.want[i] {
				t.Fatalf("got %+v, want %v", parts, tc.want)
			}
		}
	}
	id++
	parts := []Entry{{RefundOfID: &id, AmountCents: math.MaxInt64 - 123}, {RefundOfID: &id, AmountCents: 123}}
	if err := b.apply(parts, math.MaxInt64-1); err != nil || parts[0].AmountCents != 124-math.MaxInt64 || parts[1].AmountCents != -123 {
		t.Fatal(parts, err)
	}
	if err := b.apply(parts, 1); err != nil || !slices.Equal(b.left, []int64{0, 0}) {
		t.Fatal(b, err)
	}
}

func TestCategoryRangeReplaysOnlyCountedRefunds(t *testing.T) {
	d, err := db.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer d.Close()
	for _, stmt := range []string{
		"insert into accounts(id,name,type) values(1,'测试','cash')",
		"insert into categories(id,name,type) values(1,'甲','expense'),(2,'乙','expense'),(3,'丙','expense')",
		`insert into transactions(id,type,amount_cents,account_id,category_id,occurred_on,created_at,updated_at,refund_of_id,exclude_from_stats) values
		(1,'expense',6,1,3,'2025-11-30','','',null,0),
		(2,'income',1,1,null,'2026-02-01','','',1,0),
		(3,'income',1,1,null,'2025-12-01','','',1,0),
		(4,'income',1,1,null,'2026-01-21','','',1,1),
		(5,'income',3,1,null,'2026-02-01','','',1,0),
		(6,'expense',7,1,null,'2026-02-01','','',null,0)`,
		"insert into transaction_splits(transaction_id,category_id,amount_cents) values(1,2,3),(1,1,3)",
	} {
		if _, err = d.RW.Exec(stmt); err != nil {
			t.Fatal(err)
		}
	}
	feb, err := Categories(d.RO, "2026-02-01", "2026-02-28")
	if err != nil || len(feb) != 4 {
		t.Fatal(feb, err)
	}
	for i, w := range []struct{ tx, id, amount int64 }{{2, 2, -1}, {5, 1, -2}, {5, 2, -1}, {6, 0, 7}} {
		got := feb[i]
		var id int64
		if got.CategoryID != nil {
			id = *got.CategoryID
		}
		if got.TransactionID != w.tx || id != w.id || got.AmountCents != w.amount || got.Type != "expense" {
			t.Fatal(i, got, id)
		}
	}
	net, err := MonthlyExpenses(d.RO, "2026-02")
	if err != nil || len(net) != 2 || net[1] != -2 || net[2] != -2 {
		t.Fatal(net, err)
	}
}
