package notifications

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
	"sync/atomic"
	"testing"
	"time"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/httpx"
)

func TestOutboxRestartWithExpiredLease(t *testing.T) {
	d, opts := openOutboxFixture(t)
	old, err := claimJob(t.Context(), d)
	if err != nil {
		t.Fatal(err)
	}
	if err = d.Close(); err != nil {
		t.Fatal(err)
	}
	d, err = db.OpenWithOptions(opts)
	if err != nil {
		t.Fatal(err)
	}
	defer d.Close()
	if _, err = claimJob(t.Context(), d); !errors.Is(err, sql.ErrNoRows) {
		t.Fatalf("claimed an unexpired lease: %v", err)
	}
	if _, err = d.RW.Exec("update notification_jobs set next_attempt_at='2000-01-01T00:00:00Z'"); err != nil {
		t.Fatal(err)
	}
	newer, err := claimJob(t.Context(), d)
	if err != nil || newer.ID != old.ID || newer.UpdatedAt == old.UpdatedAt {
		t.Fatalf("did not recover expired lease: %v", err)
	}
	if err = renewJob(t.Context(), d, old, time.Now().UTC()); !errors.Is(err, errLeaseLost) {
		t.Fatalf("stale renewal: %v", err)
	}
	for _, cause := range []error{nil, errors.New("old failure")} {
		err = d.WithTx(t.Context(), func(tx *db.Tx) error { return completeJob(tx, old, cause) })
		if !errors.Is(err, errLeaseLost) {
			t.Fatalf("stale completion: %v", err)
		}
	}
	mockOutbox(t, func() int { return 200 })
	if err = processDelivery(t.Context(), d, newer); err != nil {
		t.Fatal(err)
	}
	checkOutboxCounts(t, d, 0, 1)
}

func TestOutboxSecondWorkerTakesNextJob(t *testing.T) {
	d := outboxTestDB(t)
	enqueueJob(d, time.Now(), []string{"budget_alert"}, "second", "title", "body")
	// A pending row can be locked by another consumer before it changes the
	// status. PostgreSQL must skip that row. SQLite serializes the two claims.
	if db.IsPostgres(d.RW) {
		tx, err := d.RW.BeginTx(t.Context(), nil)
		if err != nil {
			t.Fatal(err)
		}
		defer tx.Rollback()
		var id int64
		if err = tx.QueryRow("select id from notification_jobs where event_key='atomic-job' for update").Scan(&id); err != nil {
			t.Fatal(err)
		}
	} else if first, err := claimJob(t.Context(), d); err != nil || first.EventKey != "atomic-job" {
		t.Fatalf("first: %v %v", first, err)
	}
	ctx, cancel := context.WithTimeout(t.Context(), 2*time.Second)
	defer cancel()
	if next, err := claimJob(ctx, d); err != nil || next.EventKey != "second" {
		t.Fatalf("next: %v %v", next, err)
	}
}

func TestOutboxStartupAndCancellation(t *testing.T) {
	d := outboxTestDB(t)
	old := http.DefaultTransport
	defer func() { http.DefaultTransport = old }()
	started := make(chan struct{}, 1)
	http.DefaultTransport = roundTripFunc(func(r *http.Request) (*http.Response, error) {
		select {
		case started <- struct{}{}:
		default:
		}
		select {
		case <-r.Context().Done():
			return nil, r.Context().Err()
		case <-time.After(4 * time.Second):
			return nil, errors.New("worker did not cancel")
		}
	})
	e := NewEngine(d, true)
	defer e.Close()
	select {
	case <-started:
	case <-time.After(2 * time.Second):
		t.Fatal("worker did not pick up persisted work on startup")
	}
	at := time.Now()
	e.Close()
	if elapsed := time.Since(at); elapsed > 2*time.Second {
		t.Fatalf("shutdown took %v", elapsed)
	}
	checkOutboxCounts(t, d, 1, 0)
}

func TestOutboxRechecksChangedBudget(t *testing.T) {
	d := outboxTestDB(t)
	for _, stmt := range []string{
		"delete from notification_jobs",
		"insert into accounts(id,name,type) values(1,'cash','cash')",
		"insert into budgets(month,limit_cents) values('2026-03',1000)",
	} {
		if _, err := d.RW.Exec(stmt); err != nil {
			t.Fatal(err)
		}
	}
	expense := func() {
		t.Helper()
		err := d.WithTx(t.Context(), func(tx *db.Tx) error {
			if _, err := tx.Exec(`insert into transactions(type,amount_cents,account_id,occurred_on,created_at,updated_at)
				values('expense',600,1,'2026-03-05','','')`); err != nil {
				return err
			}
			return QueueBudgetCheck(&httpx.C{DB: d, Q: tx, Now: time.Now()}, "2026-03-05", true, nil)
		})
		if err != nil {
			t.Fatal(err)
		}
	}
	expense()
	check, err := claimJob(t.Context(), d)
	if err != nil {
		t.Fatal(err)
	}
	if jobs, err := evaluateBudget(t.Context(), d, check); err != nil || len(jobs) != 0 {
		t.Fatalf("early alert: %v %v", jobs, err)
	}
	expense()
	err = d.WithTx(t.Context(), func(tx *db.Tx) error { return completeJob(tx, check, nil) })
	if db.IsPostgres(d.RW) {
		if err != nil {
			t.Fatalf("independent PG checks: %v", err)
		}
	} else if !errors.Is(err, errLeaseLost) {
		t.Fatalf("old check discarded a newer expense: %v", err)
	}
	var calls atomic.Int32
	mockOutbox(t, func() int { calls.Add(1); return 200 })
	if err = processDueJobs(t.Context(), d); err != nil {
		t.Fatal(err)
	}
	if calls.Load() != 1 {
		t.Fatalf("new check sent %d alerts", calls.Load())
	}
	checkOutboxCounts(t, d, 0, 1)
}

func TestOutboxPartialSuccessRetriesOnlyFailedChannel(t *testing.T) {
	d := outboxTestDB(t)
	if _, err := d.RW.Exec(`insert into notification_channels(type,name,enabled,events,schedule_hour,config,created_at,updated_at)
		select type,'second',enabled,events,schedule_hour,config,created_at,updated_at from notification_channels`); err != nil {
		t.Fatal(err)
	}
	var calls atomic.Int32
	mockOutbox(t, func() int {
		if n := calls.Add(1); n > 1 && n <= 4 {
			return 503
		}
		return 200
	})
	if err := processDueJobs(t.Context(), d); err != nil {
		t.Fatal(err)
	}
	checkOutboxCounts(t, d, 1, 2)
	if _, err := d.RW.Exec("update notification_jobs set next_attempt_at='' where status='pending' and attempts=1"); err != nil {
		t.Fatal(err)
	}
	if err := processDueJobs(t.Context(), d); err != nil {
		t.Fatal(err)
	}
	if calls.Load() != 5 {
		t.Fatalf("calls=%d, want 1+3+1", calls.Load())
	}
	checkOutboxCounts(t, d, 0, 3)
}

func TestOutboxCrossMonthTransactions(t *testing.T) {
	d := outboxTestDB(t)
	if _, err := d.RW.Exec("delete from notification_jobs"); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(t.Context(), 8*time.Second)
	defer cancel()
	// Independent accounts can be synced in opposite month order. PostgreSQL
	// writers meet after the first insert. SQLite serializes them at BEGIN.
	first := make(chan struct{}, 2)
	release := make(chan struct{})
	done := make(chan error, 2)
	run := func(a, b string) {
		done <- d.WithTx(ctx, func(tx *db.Tx) error {
			c := &httpx.C{DB: d, Q: tx, Now: time.Now()}
			if err := QueueBudgetCheck(c, a, true, nil); err != nil {
				return err
			}
			first <- struct{}{}
			select {
			case <-release:
			case <-ctx.Done():
				return ctx.Err()
			}
			if err := QueueBudgetCheck(c, b, true, nil); err != nil {
				return err
			}
			return QueueBudgetCheck(c, b, true, nil)
		})
	}
	go run("2026-01-03", "2026-02-03")
	go run("2026-02-03", "2026-01-03")
	if db.IsPostgres(d.RW) {
		for range 2 {
			select {
			case <-first:
			case <-ctx.Done():
				t.Fatal("concurrent inserts did not start")
			}
		}
	}
	close(release)
	for range 2 {
		if err := <-done; err != nil {
			t.Errorf("cross-month write: %v", err)
		}
	}
	var count int
	want := 2
	if db.IsPostgres(d.RW) {
		want = 4
	}
	var distinct int
	if err := d.RO.QueryRow("select count(*),count(distinct body) from notification_jobs where event='budget_check'").Scan(&count, &distinct); err != nil || count != want || distinct != 2 {
		t.Fatalf("checks=%d want %d, month scopes=%d err=%v", count, want, distinct, err)
	}
}
