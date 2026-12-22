package budgets

import (
	"testing"
	"time"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/httpx"
)

func TestPlansCalendar(t *testing.T) {
	for _, test := range []struct{ anchor, freq, today, want string }{
		{"2024-01-31", "monthly", "2024-02-01", "2024-02-29"},
		{"2024-01-31", "monthly", "2024-02-29", "2024-02-29"},
		{"2024-01-31", "monthly", "2024-03-01", "2024-03-31"},
		{"2024-01-31", "monthly", "2025-02-01", "2025-02-28"},
		{"2024-01-30", "monthly", "2025-03-01", "2025-03-30"},
		{"2024-02-29", "yearly", "2025-01-01", "2025-02-28"},
		{"2024-02-29", "yearly", "2027-03-01", "2028-02-29"},
		{"2024-02-29", "yearly", "2028-03-01", "2029-02-28"},
		{"2024-12-29", "weekly", "2024-12-30", "2025-01-05"},
		{"1990-01-31", "monthly", "2026-12-31", "2026-12-31"},
		{"2027-01-01", "monthly", "2026-12-31", "2027-01-01"},
	} {
		if got := nextCharge(test.anchor, test.freq, test.today); got != test.want {
			t.Errorf("%+v got %s", test, got)
		}
	}
	for _, test := range []struct{ a, b, freq, anchor string }{
		{"2024-01-31", "2024-02-29", "monthly", "2024-01-31"},
		{"2024-02-29", "2024-03-31", "monthly", "2024-03-31"},
		{"2023-02-28", "2024-02-29", "yearly", "2024-02-29"},
		{"2024-02-28", "2024-03-31", "", ""},
		{"2024-01-01", "2024-03-01", "", ""},
		{"2024-01-31", "2024-02-07", "weekly", "2024-01-31"},
	} {
		if f, a := inferFrequency(test.a, test.b); f != test.freq || a != test.anchor {
			t.Errorf("%+v got %s %s", test, f, a)
		}
	}
}

func TestPlansReminderWindowAndValidation(t *testing.T) {
	d, err := db.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer d.Close()
	q := d.RW
	if _, err = q.Exec(`insert into subscriptions(name,name_key,client_key,amount_cents,status,frequency,anchor_on,reminder_days,version)
		values('Reading','reading','test',500,'active','monthly','2024-01-31',2,1)`); err != nil {
		t.Fatal(err)
	}
	for _, test := range []struct {
		at, date string
		remind   bool
	}{
		{"2024-02-26", "2024-02-29", false}, {"2024-02-27", "2024-02-29", true}, {"2024-02-29", "2024-02-29", true}, {"2024-03-01", "2024-03-31", false},
	} {
		at, _ := time.Parse(time.DateOnly, test.at)
		items, err := scheduledSubscriptions(&httpx.C{Q: q, Now: at})
		if err != nil || len(items) != 1 || items[0].Next != test.date || items[0].Remind != test.remind {
			t.Fatalf("%+v: %+v %v", test, items, err)
		}
	}
	if err := ValidatePlansBackup(q); err != nil {
		t.Fatal(err)
	}
	if _, err = q.Exec("update subscriptions set name_key='wrong'"); err != nil {
		t.Fatal(err)
	}
	if ValidatePlansBackup(q) == nil {
		t.Fatal("accepted inconsistent name key")
	}
}
