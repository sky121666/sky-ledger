package ledger

import (
	"errors"
	"testing"
	"time"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/httpx"
)

func addOutboxChannel(t *testing.T, d *db.DB) {
	t.Helper()
	if _, err := d.RW.Exec(`insert into notification_channels(type,name,enabled,events,schedule_hour,config,created_at,updated_at)
		values('webhook','fixture',1,'["budget_alert","daily_summary"]',-1,'{"webhook_url":"http://127.0.0.1/never"}','','')`); err != nil {
		t.Fatal(err)
	}
}

func TestLedgerOutboxBeforeCommit(t *testing.T) {
	f := newRecurringFixture(t)
	addOutboxChannel(t, f.d)
	abort := errors.New("rollback")
	for _, rollback := range []bool{true, false} {
		err := f.d.WithTx(t.Context(), func(tx *db.Tx) error {
			c := &httpx.C{DB: f.d, Q: tx, Now: time.Now()}
			if _, err := write(c, 0, Input{AccountID: 1, Type: "expense", AmountCents: 1234, OccurredOn: "2026-03-05"}); err != nil {
				return err
			}
			var inTx, visible int
			if err := tx.QueryRow("select count(*) from notification_jobs").Scan(&inTx); err != nil {
				return err
			}
			if err := f.d.RO.QueryRow("select count(*) from notification_jobs").Scan(&visible); err != nil {
				return err
			}
			if inTx != 1 || visible != 0 {
				t.Errorf("jobs before commit: own tx=%d, reader=%d", inTx, visible)
			}
			if rollback {
				return abort
			}
			return nil
		})
		if rollback && !errors.Is(err, abort) || !rollback && err != nil {
			t.Fatal(err)
		}
		want := 1
		if rollback {
			want = 0
		}
		f.checkLedger(want, 50000-1234*want)
		var jobs int
		if err := f.d.RO.QueryRow("select count(*) from notification_jobs").Scan(&jobs); err != nil || jobs != want {
			t.Errorf("jobs after rollback=%t: got %d want %d, err=%v", rollback, jobs, want, err)
		}
	}
}

func TestOutboxFailureRollsBackLedgerAndRule(t *testing.T) {
	f := newRecurringFixture(t)
	addOutboxChannel(t, f.d)
	now := time.Now()
	today := now.Format(time.DateOnly)
	f.create(today, "daily", true)
	if _, err := f.d.RW.Exec(`create trigger block_outbox before insert on notification_jobs begin select raise(abort,'outbox unavailable'); end`); err != nil {
		t.Fatal(err)
	}
	if r := f.send("POST", "/transactions", historyDraft()); r.Code < 400 {
		t.Errorf("accepted transaction despite outbox error: %d", r.Code)
	}
	if n, err := RunDueRecurring(t.Context(), f.d, now); n != 0 || err == nil {
		t.Errorf("automatic entries=%d err=%v", n, err)
	}
	f.checkLedger(0, 50000)
	row := f.call("GET", "/recurring", nil, 200)["items"].([]any)[0].(map[string]any)
	if row["next_run_on"] != today {
		t.Errorf("rule advanced on rollback: %v", row)
	}
}

func TestRecurringSummaryOutboxRollback(t *testing.T) {
	f := newRecurringFixture(t)
	addOutboxChannel(t, f.d)
	now := time.Now()
	first := now.AddDate(0, 0, -1).Format(time.DateOnly)
	f.create(first, "daily", true)
	if _, err := f.d.RW.Exec(`create trigger block_summary before insert on notification_jobs when new.event like 'daily_summary%' begin select raise(abort,'outbox unavailable'); end`); err != nil {
		t.Fatal(err)
	}
	if n, err := RunDueRecurring(t.Context(), f.d, now); n != 0 || err == nil {
		t.Fatalf("failed summary: entries=%d err=%v", n, err)
	}
	f.checkLedger(0, 50000)
	var jobs int
	if err := f.d.RO.QueryRow("select count(*) from notification_jobs").Scan(&jobs); err != nil || jobs != 0 {
		t.Fatalf("leaked check after rollback jobs=%d err=%v", jobs, err)
	}
	if _, err := f.d.RW.Exec("drop trigger block_summary"); err != nil {
		t.Fatal(err)
	}
	if n, err := RunDueRecurring(t.Context(), f.d, now); n != 2 || err != nil {
		t.Fatalf("retry: entries=%d err=%v", n, err)
	}
	f.checkLedger(2, 30000)
	var body string
	if err := f.d.RO.QueryRow("select body from notification_jobs where event_key=?", "realtime_recurring:"+now.Format(time.DateOnly)).Scan(&body); err != nil {
		t.Fatal(err)
	}
	if body != "• "+first+"：房租 ¥100.00\n• "+now.Format(time.DateOnly)+"：房租 ¥100.00" {
		t.Errorf("incomplete daily summary: %s", body)
	}
}

func TestLedgerOutboxOnlyForEnabledSubscriptions(t *testing.T) {
	f := newRecurringFixture(t)
	f.call("POST", "/transactions", historyDraft(), 201)
	addOutboxChannel(t, f.d)
	for _, sql := range []string{"update notification_channels set enabled=0", `update notification_channels set enabled=1,events='["inventory_expiry"]'`} {
		if _, err := f.d.RW.Exec(sql); err != nil {
			t.Fatal(err)
		}
		f.call("POST", "/transactions", historyDraft(), 201)
	}
	f.checkLedger(3, 47450)
	var n int
	if err := f.d.RO.QueryRow("select count(*) from notification_jobs").Scan(&n); err != nil || n != 0 {
		t.Fatalf("unsubscribed jobs=%d err=%v", n, err)
	}
}
