package notifications

import (
	"context"
	"io"
	"net/http"
	"os"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"sky-ledger/internal/platform/db"
)

// Seed the same durable rows as the producer without depending on HTTP.
func enqueueJob(d *db.DB, now time.Time, events []string, key, title, body string) {
	err := d.WithTx(context.Background(), func(tx *db.Tx) error {
		_, err := putJob(tx, now, notificationJob{EventKey: key, Event: strings.Join(events, "|"), Title: title, Body: body})
		return err
	})
	if err != nil {
		panic(err)
	}
}

func outboxTestDB(t *testing.T) *db.DB {
	t.Helper()
	d, _ := openOutboxFixture(t)
	return d
}

func openOutboxFixture(t *testing.T) (*db.DB, db.Options) {
	t.Helper()
	opts := db.Options{Path: t.TempDir() + "/jobs.db"}
	if dsn := os.Getenv("LEDGER_TEST_POSTGRES_DSN"); dsn != "" {
		opts = db.Options{Driver: db.DriverPostgres, DSN: dsn}
	}
	d, err := db.OpenWithOptions(opts)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { d.Close() })
	if db.IsPostgres(d.RW) {
		if _, err := d.RW.Exec(db.TruncateAllPostgresSQL()); err != nil {
			t.Fatal(err)
		}
	}
	if _, err = d.RW.Exec(`insert into notification_channels(type,name,enabled,events,schedule_hour,config,created_at,updated_at)
		values('webhook','fixture',1,'["budget_alert"]',-1,'{"webhook_url":"https://192.0.2.1/notify","allow_private_ip":true}','','')`); err != nil {
		t.Fatal(err)
	}
	enqueueJob(d, time.Now(), []string{"budget_alert"}, "atomic-job", "old", "body")
	return d, opts
}

func mockOutbox(t *testing.T, run func() int) {
	t.Helper()
	old := http.DefaultTransport
	t.Cleanup(func() { http.DefaultTransport = old })
	http.DefaultTransport = roundTripFunc(func(*http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: run(), Body: io.NopCloser(strings.NewReader(`{}`))}, nil
	})
}

func checkOutboxCounts(t *testing.T, d *db.DB, jobs, logs int) {
	t.Helper()
	var gotJobs, gotLogs int
	if err := d.RO.QueryRow("select (select count(*) from notification_jobs), (select count(*) from notification_logs)").Scan(&gotJobs, &gotLogs); err != nil {
		t.Fatal(err)
	}
	if gotJobs != jobs || gotLogs != logs {
		t.Errorf("jobs=%d logs=%d, want %d/%d", gotJobs, gotLogs, jobs, logs)
	}
}

func TestOutboxExclusiveClaim(t *testing.T) {
	d := outboxTestDB(t)
	started, release := make(chan struct{}), make(chan struct{})
	var calls atomic.Int32
	mockOutbox(t, func() int {
		if calls.Add(1) == 1 {
			close(started)
			select {
			case <-release:
			case <-time.After(5 * time.Second):
			}
		}
		return 200
	})
	done := make(chan error, 1)
	go func() { done <- processDueJobs(t.Context(), d) }()
	select {
	case <-started:
	case err := <-done:
		t.Fatalf("first worker exited before sending: %v", err)
	}
	ctx, cancel := context.WithTimeout(t.Context(), 2*time.Second)
	defer cancel()
	err := processDueJobs(ctx, d)
	close(release)
	if firstErr := <-done; firstErr != nil || err != nil {
		t.Fatalf("workers: %v %v", firstErr, err)
	}
	if n := calls.Load(); n != 1 {
		t.Errorf("expected exclusive delivery, got %d calls", n)
	}
	checkOutboxCounts(t, d, 0, 1)
}

func TestOutboxDeadReentry(t *testing.T) {
	d := outboxTestDB(t)
	if _, err := d.RW.Exec("update notification_jobs set status='dead', attempts=8, last_error='old error', next_attempt_at='9999-12-31T23:59:59Z'"); err != nil {
		t.Fatal(err)
	}
	enqueueJob(d, time.Now(), []string{"budget_alert"}, "atomic-job", "new", "new body")
	var n int
	if err := d.RO.QueryRow("select count(*) from notification_jobs where status='pending' and title='new' and body='new body' and attempts=0 and last_error=''").Scan(&n); err != nil || n != 1 {
		t.Fatalf("revived jobs=%d, err=%v", n, err)
	}
}

func TestOutboxAtomicDeliveryFailure(t *testing.T) {
	for _, op := range []string{"delete", "update", "log"} {
		t.Run(op, func(t *testing.T) {
			d := outboxTestDB(t)
			// Introduce a database failure only after an outbound attempt, never on claim.
			var installed atomic.Bool
			mockOutbox(t, func() int {
				if installed.CompareAndSwap(false, true) {
					stmt := "alter table notification_jobs rename to interrupted_jobs"
					if op == "log" {
						stmt = "alter table notification_logs rename to interrupted_logs"
					}
					if _, err := d.RW.Exec(stmt); err != nil {
						t.Errorf("install fault: %v", err)
					}
				}
				if op == "update" {
					return 503
				}
				return 200
			})
			if err := processDueJobs(t.Context(), d); err == nil {
				t.Error("worker hid a persistence error")
			}
			stmt := "alter table interrupted_jobs rename to notification_jobs"
			if op == "log" {
				stmt = "alter table interrupted_logs rename to notification_logs"
			}
			if _, err := d.RW.Exec(stmt); err != nil {
				t.Fatal(err)
			}
			checkOutboxCounts(t, d, 1, 0)
		})
	}
}
