package widgets

import (
	"context"
	"reflect"
	"testing"
	"time"

	"sky-ledger/internal/modules/analytics"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/httpx"
)

func widgetDB(t testing.TB) *db.DB {
	t.Helper()
	d, e := db.Open(t.TempDir() + "/test.db")
	if e != nil {
		t.Fatal(e)
	}
	t.Cleanup(func() { d.Close() })
	if _, e = d.RW.Exec("insert into accounts(name,type) values('cash','cash')"); e != nil {
		t.Fatal(e)
	}
	return d
}

func TestSnapshotDaysAndPreviousMonth(t *testing.T) {
	d := widgetDB(t)
	_, e := d.RW.Exec(`insert into transactions(type,amount_cents,account_id,occurred_on,created_at,updated_at) values
 ('income',900,1,'2025-12-29','',''),('expense',200,1,'2025-12-31','',''),
 ('expense',20,1,'2026-01-01','',''),('income',10,1,'2026-01-01','',''),
 ('expense',30,1,'2026-01-02','',''),('income',40,1,'2026-01-06','','')`)
	if e != nil {
		t.Fatal(e)
	}
	for _, tc := range []struct {
		day  int
		want int64
	}{{2, 3}, {3, 3}, {4, 0}, {6, 1}} {
		c := &httpx.C{Q: d.RO, Now: time.Date(2026, 1, tc.day, 1, 0, 0, 0, time.FixedZone("CST", 8*3600))}
		got, e := snapshot(c, "2026-01")
		if e != nil {
			t.Fatal(e)
		}
		if got.PrevMonthIncomeCents != 900 || got.PrevMonthExpenseCents != 200 || got.ActiveDays != 3 || got.StreakDays != tc.want || got.GoalsPreview == nil || len(got.GoalsPreview) != 0 {
			t.Fatalf("day %d: %+v", tc.day, got)
		}
		e = d.WithTx(context.Background(), func(tx *db.Tx) error {
			c.Q = tx
			serial, err := snapshot(c, "2026-01")
			if err == nil && !reflect.DeepEqual(got, serial) {
				t.Errorf("transaction snapshot differs: %+v", serial)
			}
			return err
		})
		if e != nil {
			t.Fatal(e)
		}
	}
}

func TestSnapshotGoals(t *testing.T) {
	d := widgetDB(t)
	_, e := d.RW.Exec(`insert into savings_goals(client_key,name,target_cents,due_on,version) values
 ('a','done',100,'2025-01-01',1),('b','later',200,'',1),('c','first',300,'2026-03-01',1);
 insert into savings_entries(goal_id,client_key,amount_cents,occurred_on,note,revoked) values
 (1,'one',100,'2025-01-01','',0),(3,'two',40,'2025-01-01','',0),(3,'three',260,'2025-01-01','',1)`)
	if e != nil {
		t.Fatal(e)
	}
	c := &httpx.C{Q: d.RO, Now: time.Date(2026, 1, 2, 0, 0, 0, 0, time.UTC)}
	got, e := snapshot(c, "2025-12")
	if e != nil {
		t.Fatal(e)
	}
	want := []goalPreview{{3, "first", 300, 40, "2026-03-01", false}, {2, "later", 200, 0, "", false}, {1, "done", 100, 100, "2025-01-01", true}}
	if !reflect.DeepEqual(got.GoalsPreview, want) {
		t.Fatalf("goals: %+v", got.GoalsPreview)
	}
	_, e = d.RW.Exec(`insert into savings_goals(client_key,name,target_cents,due_on,version) values
 ('d','tie',100,'2026-03-01',1),('e','early',100,'2026-02-01',1)`)
	if e != nil {
		t.Fatal(e)
	}
	got, e = snapshot(c, "2025-12")
	if e != nil {
		t.Fatal(e)
	}
	g := got.GoalsPreview
	if len(g) != 3 || g[0].ID != 5 || g[1].ID != 4 || g[2].ID != 3 {
		t.Fatalf("goals: %+v", g)
	}
}

func TestSnapshotMatchesAnalytics(t *testing.T) {
	d := widgetDB(t)
	_, e := d.RW.Exec(`insert into accounts(name,type) values('bank','cash');
 insert into transactions(id,type,amount_cents,account_id,to_account_id,occurred_on,refund_of_id,exclude_from_stats,created_at,updated_at) values
 (1,'expense',500,1,null,'2025-12-01',null,0,'',''),
 (2,'income',100,1,null,'2025-12-31',1,0,'',''),
 (3,'income',900,1,null,'2025-12-31',null,0,'',''),
 (4,'expense',300,1,null,'2025-12-31',null,1,'',''),
 (5,'income',200,1,null,'2026-01-01',1,0,'',''),
 (6,'expense',50,1,null,'2026-01-01',null,0,'',''),
 (7,'income',400,1,null,'2026-01-02',null,0,'',''),
 (8,'income',10,1,null,'2026-01-03',1,1,'',''),
 (9,'income',600,1,null,'2026-01-03',null,1,'',''),
 (10,'transfer',700,1,2,'2026-01-31',null,0,'',''),
 (11,'expense',1000,1,null,'2026-02-01',null,0,'',''),
 (12,'income',1000,1,null,'2025-11-30',null,0,'','')`)
	if e != nil {
		t.Fatal(e)
	}
	c := &httpx.C{Q: d.RO, Now: time.Date(2026, 1, 3, 0, 0, 0, 0, time.UTC)}
	got, e := snapshot(c, "2026-01")
	if e != nil {
		t.Fatal(e)
	}
	curr, e := analytics.Summarize(c.Q, "2026-01")
	if e != nil {
		t.Fatal(e)
	}
	prev, e := analytics.Summarize(c.Q, "2025-12")
	if e != nil {
		t.Fatal(e)
	}
	if got.TxCount != 6 || got.ActiveDays != 4 || got.StreakDays != 4 ||
		got.MonthIncomeCents != curr.IncomeCents || got.MonthExpenseCents != curr.ExpenseCents ||
		got.MonthBalanceCents != curr.BalanceCents || got.SavingsRateBps != curr.SavingsRateBps ||
		got.PrevMonthIncomeCents != prev.IncomeCents || got.PrevMonthExpenseCents != prev.ExpenseCents {
		t.Fatalf("snapshot=%+v current=%+v previous=%+v", got, curr, prev)
	}
}

func TestStreakDaysPages(t *testing.T) {
	d := widgetDB(t)
	_, e := d.RW.Exec(`with recursive dates(n) as (select 0 union all select n+1 from dates where n<121)
 insert into transactions(type,amount_cents,account_id,occurred_on,created_at,updated_at)
 select 'expense',1,1,date('2026-01-01','+'||n||' days'),'','' from dates
 union all select 'income',1,1,'2026-03-01','',''
 union all select 'income',1,1,'2025-12-30','',''`)
	if e != nil {
		t.Fatal(e)
	}
	start := time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)
	for _, tc := range []struct{ offset, want int }{
		{58, 59}, {59, 60}, {60, 61}, {119, 120}, {120, 121}, {121, 122}, {122, 122}, {123, 0},
	} {
		c := &httpx.C{Q: d.RO, Now: start.AddDate(0, 0, tc.offset)}
		got, e := streakDays(c)
		if e != nil || got != int64(tc.want) {
			t.Errorf("%s: got %d, want %d, err=%v", c.Today(), got, tc.want, e)
		}
	}
}

func BenchmarkWidgetsSnapshot10k(b *testing.B) {
	d := widgetDB(b)
	_, e := d.RW.Exec(`with recursive nums(n) as (select 1 union all select n+1 from nums where n<10000)
 insert into transactions(type,amount_cents,account_id,occurred_on,created_at,updated_at)
 select case when n%5=0 then 'income' else 'expense' end,n,1,date('2026-01-31','-'||(n%365)||' days'),'','' from nums`)
	if e != nil {
		b.Fatal(e)
	}
	c := &httpx.C{Q: d.RO, Now: time.Date(2026, 1, 31, 12, 0, 0, 0, time.UTC)}
	for b.Loop() {
		got, e := snapshot(c, "2026-01")
		if e != nil || got.StreakDays != 365 || got.ActiveDays != 31 {
			b.Fatalf("snapshot: %v, streak=%d active=%d", e, got.StreakDays, got.ActiveDays)
		}
	}
}
