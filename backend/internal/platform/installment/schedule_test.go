package installment

import (
	"math"
	"testing"
)

func TestScheduleProgress(t *testing.T) {
	s := Schedule{TotalCents: 30001, RemainingCents: 30001, InstallmentCents: 10000, TotalPeriods: 3, DueDay: 31, NextDueDate: "2024-01-31"}
	for _, step := range []struct {
		amount, periods, due int64
		date                 string
	}{
		{2000, 0, 8000, "2024-01-31"},
		{7999, 0, 1, "2024-01-31"},
		{1, 1, 10000, "2024-02-29"},
		{10000, 2, 10001, "2024-03-31"},
		{10000, 2, 1, "2024-03-31"},
		{1, 3, 0, "2024-03-31"},
	} {
		next, err := s.Pay(step.amount)
		if err != nil || next.PaidPeriods != step.periods || next.DueCents() != step.due || next.NextDueDate != step.date {
			t.Fatalf("pay %d: %+v, due %d, err %v", step.amount, next, next.DueCents(), err)
		}
		s = next
	}
}

func TestLegacyScheduleDateCorrection(t *testing.T) {
	for _, tc := range []struct {
		name                        string
		remaining, recorded, actual int64
		date, want                  string
	}{
		{"partial payment", 38000, 1, 0, "2024-02-29", "2024-01-31"},
		{"many partial payments", 28000, 4, 1, "2024-05-31", "2024-02-29"},
		{"one payment covering two periods", 15000, 1, 2, "2024-02-29", "2024-03-31"},
		{"opening balance", 15000, 0, 2, "2024-02-29", "2024-02-29"},
		{"manual date", 38000, 1, 0, "2024-02-27", "2024-02-27"},
		{"no date", 38000, 1, 0, "", ""},
		{"settled", 0, 1, 4, "2024-01-31", "2024-01-31"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			old := Schedule{TotalCents: 40000, RemainingCents: tc.remaining, InstallmentCents: 10000, TotalPeriods: 4,
				PaidPeriods: tc.recorded, DueDay: 31, NextDueDate: tc.date}
			got := old.Current()
			if got.PaidPeriods != tc.actual || got.NextDueDate != tc.want || got.Current() != got {
				t.Fatalf("got %+v, want %d periods due on %q, stable across reads", got, tc.actual, tc.want)
			}
		})
	}
}

func TestScheduleBoundaries(t *testing.T) {
	s := Schedule{TotalCents: math.MaxInt64, RemainingCents: math.MaxInt64, InstallmentCents: math.MaxInt64 - 1, NextDueDate: "2026-12-25", DueDay: 25}
	if s.DueCents() != math.MaxInt64-1 || s.Recount().TotalPeriods != 2 {
		t.Fatal("overflow in period calculation")
	}
	if _, _, err := DueBetween([]Schedule{s, s}, "", "2026-12-25"); err == nil {
		t.Fatal("sum overflow should fail")
	}
	end, err := s.Pay(math.MaxInt64)
	if err != nil || end.RemainingCents != 0 || end.PaidPeriods != 2 {
		t.Fatalf("early settlement: %+v %v", end, err)
	}
	s.NextDueDate = "9999-12-25"
	if _, err := s.Pay(math.MaxInt64 - 1); err == nil {
		t.Fatal("out-of-range next date was accepted")
	}
	s.NextDueDate = ""
	if p, err := s.Pay(math.MaxInt64 - 1); err != nil || p.NextDueDate != "" || p.PaidPeriods != 1 || p.DueCents() != 1 {
		t.Fatalf("undated plan: %+v %v", p, err)
	}
}
