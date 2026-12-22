package notifications

import (
	"strings"
	"testing"
	"time"

	"sky-ledger/internal/platform/db"
)

func TestInstallmentReminder(t *testing.T) {
	d, err := db.Open(t.TempDir() + "/test.db")
	if err != nil {
		t.Fatal(err)
	}
	defer d.Close()
	now := time.Date(2026, 12, 22, 12, 0, 0, 0, time.Local)
	check := func(want string) {
		t.Helper()
		_, body, ok, e := buildDigest(d.RO, now, []string{"liability_due"})
		if e != nil || !ok || !strings.HasSuffix(body, want) {
			t.Fatalf("reminder %q, %v, expected %q", body, e, want)
		}
	}
	if _, err = d.RW.Exec("insert into plans(name,total_cents,remaining_cents,installment_cents,total_periods,paid_periods,next_due_date) values('测试分期',15000,5000,10000,2,1,'2026-12-24')"); err != nil {
		t.Fatal(err)
	}
	check("1 笔分期近期应还，合计 ¥50.00")
	if _, err = d.RW.Exec(`insert into plans(name,total_cents,remaining_cents,installment_cents,total_periods,paid_periods,due_day,next_due_date) values
	('旧部分还款',30000,28000,10000,3,1,25,'2027-01-25'),
	('部分还款',30000,17500,10000,3,1,20,'2026-12-20'),
	('尚未到期',30000,30000,10000,3,0,26,'2026-12-26'),
	('未设日期',30000,30000,10000,3,0,25,''),
	('已还清',30000,0,10000,3,3,25,'2026-12-25')`); err != nil {
		t.Fatal(err)
	}
	check("3 笔分期近期应还，合计 ¥205.00")
}
