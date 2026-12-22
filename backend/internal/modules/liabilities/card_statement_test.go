package liabilities

import (
	"math"
	"testing"
	"time"

	"sky-ledger/internal/modules/accounts"
)

func TestCardCalendar(t *testing.T) {
	for _, test := range []struct {
		asOf                    string
		cutoff, due             int
		start, end, next, dueOn string
	}{
		{"2023-02-27", 31, 31, "2023-01-01", "2023-01-31", "2023-02-28", "2023-02-28"},
		{"2023-02-28", 31, 31, "2023-02-01", "2023-02-28", "2023-03-31", "2023-03-31"},
		{"2024-02-29", 30, 31, "2024-01-31", "2024-02-29", "2024-03-30", "2024-03-31"},
		{"2024-03-30", 30, 31, "2024-03-01", "2024-03-30", "2024-04-30", "2024-03-31"},
		{"2025-01-01", 25, 5, "2024-11-26", "2024-12-25", "2025-01-25", "2025-01-05"},
		{"2025-01-01", 1, 20, "2024-12-02", "2025-01-01", "2025-02-01", "2025-01-20"},
	} {
		date, _ := time.Parse(time.DateOnly, test.asOf)
		b := newStatement(accounts.Account{}, cardSettings{StatementDay: test.cutoff, DueDay: test.due}, date)
		if b.StatementStart != test.start || b.StatementOn != test.end || b.NextStatementOn != test.next || b.DueOn != test.dueOn {
			t.Fatalf("case %+v: %+v", test, b)
		}
	}
}

func TestCardMinimumRounding(t *testing.T) {
	s := cardSettings{MinimumBPS: 10000}
	if minimumDue(math.MaxInt64, s) != math.MaxInt64 {
		t.Fatal("minimum overflow")
	}
	s.MinimumBPS = 1
	if minimumDue(1, s) != 1 || minimumDue(10000, s) != 1 || minimumDue(10001, s) != 2 {
		t.Fatal("fractional cent rounding")
	}
	s.MinimumFloorCents = 900
	if minimumDue(800, s) != 800 || minimumDue(10000, s) != 900 {
		t.Fatal("minimum floor or cap")
	}
	zero := int64(0)
	s.ManualMinimumCents = &zero
	if minimumDue(10000, s) != 0 {
		t.Fatal("manual zero ignored")
	}
}

func TestCardBackupCalendar(t *testing.T) {
	f := newPlanFixture(t)
	if e := ValidateCardsBackup(f.d.RO); e != nil {
		t.Fatal(e)
	}
	_, e := f.d.RW.Exec(`insert into accounts(name,type,is_archived) values('旧卡','credit',1)`)
	if e != nil {
		t.Fatal(e)
	}
	_, e = f.d.RW.Exec(`insert into card_settings(id,statement_day,due_day,minimum_bps,minimum_floor_cents,
		opening_cents,manual_minimum_cents,manual_statement_on,version) values (3,31,10,1000,0,500,150,'2024-02-29',1)`)
	if e != nil {
		t.Fatal(e)
	}
	if e = ValidateCardsBackup(f.d.RO); e != nil {
		t.Fatal(e)
	}
	for _, bad := range []string{"2024-02-28", "2023-02-29", "2024-99-99"} {
		if _, e = f.d.RW.Exec("update card_settings set manual_statement_on=?", bad); e != nil {
			t.Fatal(e)
		}
		if e = ValidateCardsBackup(f.d.RO); e == nil {
			t.Fatalf("accepted %s", bad)
		}
	}
	if _, e = f.d.RW.Exec("delete from accounts where id=3"); e != nil {
		t.Fatal(e)
	}
	if e = ValidateCardsBackup(f.d.RO); e != nil {
		t.Fatal(e)
	}
}
