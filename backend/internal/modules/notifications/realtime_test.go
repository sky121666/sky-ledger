package notifications

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"sky-ledger/internal/platform/db"
)

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestEngineQueueDoesNotDropJobs(t *testing.T) {
	d, err := db.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer d.Close()
	e := NewEngine(d, true)
	defer e.Close()
	var completed atomic.Int64
	for range 1024 {
		e.submit(func() { completed.Add(1) })
	}
	deadline := time.Now().Add(3 * time.Second)
	for completed.Load() < 1024 && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	if got := completed.Load(); got != 1024 {
		t.Fatalf("lossless queue completed %d jobs, want 1024", got)
	}
}

func TestNotificationOutboxRetriesAndRemovesDeliveredJob(t *testing.T) {
	d, err := db.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer d.Close()
	config, _ := json.Marshal(map[string]any{"webhook_url": "https://hooks.example.invalid/notify"})
	events, _ := json.Marshal([]string{"budget_alert"})
	stamp := time.Now().UTC().Format(time.RFC3339)
	if _, err = d.RW.Exec(`insert into notification_channels(type,name,enabled,events,schedule_hour,config,created_at,updated_at) values(?,?,?,?,?,?,?,?)`,
		"webhook", "测试通道", 1, string(events), -1, string(config), stamp, stamp); err != nil {
		t.Fatal(err)
	}
	enqueueJob(d, time.Now(), []string{"budget_alert"}, "test-job", "预算提醒", "测试内容")
	attempts := 0
	old := http.DefaultTransport
	defer func() { http.DefaultTransport = old }()
	http.DefaultTransport = roundTripFunc(func(*http.Request) (*http.Response, error) {
		attempts++
		status := 500
		body := `{"ok":false}`
		if attempts == 3 {
			status = 200
			body = `{"ok":true}`
		}
		return &http.Response{StatusCode: status, Body: io.NopCloser(strings.NewReader(body))}, nil
	})
	if err = processDueJobs(context.Background(), d); err != nil {
		t.Fatal(err)
	}
	if attempts != 3 {
		t.Fatalf("expected three delivery attempts, got %d", attempts)
	}
	var jobs, sent int
	if err = d.RW.QueryRow("select count(*) from notification_jobs").Scan(&jobs); err != nil {
		t.Fatal(err)
	}
	if err = d.RW.QueryRow("select count(*) from notification_logs where status='sent'").Scan(&sent); err != nil {
		t.Fatal(err)
	}
	if jobs != 0 || sent != 1 {
		t.Fatalf("outbox result jobs=%d sent=%d", jobs, sent)
	}
	// Same-day re-trigger with the same event_key must be deduplicated against notification_logs.
	enqueueJob(d, time.Now(), []string{"budget_alert"}, "test-job", "预算提醒", "测试内容")
	if err = processDueJobs(context.Background(), d); err != nil {
		t.Fatal(err)
	}
	if attempts != 3 {
		t.Fatalf("expected same-day duplicate job to be skipped, attempts=%d", attempts)
	}
}

func TestNotificationOutboxStopsAtMaxAttempts(t *testing.T) {
	d, err := db.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer d.Close()
	config, _ := json.Marshal(map[string]any{"webhook_url": "https://hooks.example.invalid/notify"})
	events, _ := json.Marshal([]string{"budget_alert"})
	stamp := time.Now().UTC().Format(time.RFC3339)
	if _, err = d.RW.Exec(`insert into notification_channels(type,name,enabled,events,schedule_hour,config,created_at,updated_at) values(?,?,?,?,?,?,?,?)`,
		"webhook", "失败通道", 1, string(events), -1, string(config), stamp, stamp); err != nil {
		t.Fatal(err)
	}
	enqueueJob(d, time.Now(), []string{"budget_alert"}, "cap-job", "预算提醒", "测试内容")
	if _, err = d.RW.Exec("update notification_jobs set attempts=?", maxJobAttempts-1); err != nil {
		t.Fatal(err)
	}
	old := http.DefaultTransport
	defer func() { http.DefaultTransport = old }()
	http.DefaultTransport = roundTripFunc(func(*http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: 500, Body: io.NopCloser(strings.NewReader(`{"ok":false}`))}, nil
	})
	if err = processDueJobs(context.Background(), d); err != nil {
		t.Fatal(err)
	}
	var attempts int
	var next, status string
	if err = d.RO.QueryRow("select attempts,next_attempt_at,status from notification_jobs where event_key='cap-job'").Scan(&attempts, &next, &status); err != nil {
		t.Fatal(err)
	}
	if attempts != maxJobAttempts || next != "9999-12-31T23:59:59Z" || status != "dead" {
		t.Fatalf("unexpected capped job state: attempts=%d next=%s status=%s", attempts, next, status)
	}
}
