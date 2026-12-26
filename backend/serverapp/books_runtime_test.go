package serverapp

import (
	"context"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"sky-ledger/internal/platform/auth"
	"sky-ledger/internal/platform/db"
)

func newTestBookHub(t *testing.T, worker bool) (*BookHub, *db.DB) {
	t.Helper()
	root, err := db.Open(filepath.Join(t.TempDir(), "root.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = root.Close() })
	hub := NewBookHub(root, auth.Key("test-secret-key"), worker)
	t.Cleanup(hub.Close)
	return hub, root
}

func provisionTestBook(t *testing.T, hub *BookHub, id string) {
	t.Helper()
	if err := hub.provision(context.Background(), hub.root.RW, id); err != nil {
		t.Fatalf("provision %s: %v", id, err)
	}
}

func TestBookHubLRUEvictionAndReopen(t *testing.T) {
	hub, root := newTestBookHub(t, true)
	hub.SetPoolPolicy(3, 0) // main + at most 2 secondary books

	for _, id := range []string{"00000000000000000000000000000001", "00000000000000000000000000000002", "00000000000000000000000000000003"} {
		provisionTestBook(t, hub, id)
	}
	b1 := "00000000000000000000000000000001"
	b2 := "00000000000000000000000000000002"
	b3 := "00000000000000000000000000000003"

	ctx := context.Background()
	d1, err := hub.open(ctx, b1)
	if err != nil {
		t.Fatal(err)
	}
	d2, err := hub.open(ctx, b2)
	if err != nil {
		t.Fatal(err)
	}
	// Touch b1 so b2 becomes the least recently used secondary book.
	if got, err := hub.open(ctx, b1); err != nil || got != d1 {
		t.Fatalf("expected cached b1 store, err=%v", err)
	}
	hub.mu.Lock()
	b2Done := hub.active[b2].done
	hub.mu.Unlock()

	// Opening b3 must evict b2 while keeping main and b1.
	d3, err := hub.open(ctx, b3)
	if err != nil {
		t.Fatal(err)
	}
	if d3 == nil {
		t.Fatal("expected non-nil d3")
	}

	hub.mu.Lock()
	_, hasMain := hub.active["main"]
	_, hasB1 := hub.active[b1]
	_, hasB2 := hub.active[b2]
	_, hasB3 := hub.active[b3]
	activeLen := len(hub.active)
	hub.mu.Unlock()

	if !hasMain || !hasB1 || hasB2 || !hasB3 || activeLen != 3 {
		t.Fatalf("unexpected active set: main=%v b1=%v b2=%v b3=%v len=%d", hasMain, hasB1, hasB2, hasB3, activeLen)
	}
	// Evicted runtime scheduler goroutine must already be stopped.
	select {
	case <-b2Done:
	default:
		t.Fatal("evicted book scheduler goroutine was not stopped")
	}
	// Evicted store connection pool must be closed.
	var one int
	if err := d2.RO.QueryRow("select 1").Scan(&one); err == nil {
		t.Fatal("expected evicted book DB pool to be closed")
	}
	// Main store must remain open and usable.
	if got, err := hub.open(ctx, "main"); err != nil || got != root {
		t.Fatalf("main book should never be evicted, err=%v", err)
	}

	// Reopening b2 should succeed with a fresh working connection pool (and evict b1).
	reopened, err := hub.open(ctx, b2)
	if err != nil {
		t.Fatalf("reopen b2: %v", err)
	}
	if reopened == d2 {
		t.Fatal("expected fresh *db.DB instance after reopen")
	}
	var ready bool
	if err := reopened.RO.QueryRow("select exists(select 1 from preferences where id=1)").Scan(&ready); err != nil || !ready {
		t.Fatalf("reopened b2 query failed: ready=%v err=%v", ready, err)
	}
}

func TestBookHubIdleEvictionKeepsMain(t *testing.T) {
	hub, _ := newTestBookHub(t, true)

	var clockMu sync.Mutex
	now := time.Date(2026, 1, 1, 10, 0, 0, 0, time.UTC)
	hub.mu.Lock()
	hub.nowFn = func() time.Time {
		clockMu.Lock()
		defer clockMu.Unlock()
		return now
	}
	hub.mu.Unlock()
	hub.SetPoolPolicy(10, 5*time.Minute)

	b1 := "00000000000000000000000000000011"
	b2 := "00000000000000000000000000000012"
	provisionTestBook(t, hub, b1)
	provisionTestBook(t, hub, b2)

	ctx := context.Background()
	d1, err := hub.open(ctx, b1)
	if err != nil {
		t.Fatal(err)
	}

	clockMu.Lock()
	now = now.Add(3 * time.Minute)
	clockMu.Unlock()

	if _, err := hub.open(ctx, b2); err != nil {
		t.Fatal(err)
	}

	// Advance 3 more minutes: b1 is idle 6m (>=5m), b2 is idle 3m (<5m).
	clockMu.Lock()
	now = now.Add(3 * time.Minute)
	clockMu.Unlock()

	if n := hub.EvictIdle(); n != 1 {
		t.Fatalf("expected 1 idle eviction, got %d", n)
	}
	var one int
	if err := d1.RO.QueryRow("select 1").Scan(&one); err == nil {
		t.Fatal("expected idle evicted b1 pool to be closed")
	}

	// Advance another 10 minutes: b2 is evicted, main must remain.
	clockMu.Lock()
	now = now.Add(10 * time.Minute)
	clockMu.Unlock()

	if n := hub.EvictIdle(); n != 1 {
		t.Fatalf("expected 1 idle eviction for b2, got %d", n)
	}
	hub.mu.Lock()
	_, hasMain := hub.active["main"]
	activeLen := len(hub.active)
	hub.mu.Unlock()
	if !hasMain || activeLen != 1 {
		t.Fatalf("expected only main active, hasMain=%v len=%d", hasMain, activeLen)
	}
}

func TestBookHubConcurrentEvictionRace(t *testing.T) {
	hub, _ := newTestBookHub(t, true)
	hub.SetPoolPolicy(2, 0) // main + 1 secondary book to maximize eviction churn

	ids := []string{
		"00000000000000000000000000000021",
		"00000000000000000000000000000022",
		"00000000000000000000000000000023",
		"00000000000000000000000000000024",
	}
	for _, id := range ids {
		provisionTestBook(t, hub, id)
	}

	var wg sync.WaitGroup
	for g := range 8 {
		wg.Add(1)
		go func(worker int) {
			defer wg.Done()
			ctx := context.Background()
			for i := range 12 {
				id := ids[(worker+i)%len(ids)]
				store, err := hub.open(ctx, id)
				if err != nil {
					t.Errorf("open %s: %v", id, err)
					return
				}
				if store == nil {
					t.Errorf("nil store for %s", id)
					return
				}
				if i%3 == 0 {
					hub.EvictIdle()
				}
			}
		}(g)
	}
	wg.Wait()

	hub.mu.Lock()
	_, hasMain := hub.active["main"]
	activeLen := len(hub.active)
	hub.mu.Unlock()
	if !hasMain || activeLen > 2 {
		t.Fatalf("expected main present and activeLen<=2, hasMain=%v len=%d", hasMain, activeLen)
	}
}

func TestBookHubEvictionWaitsForInFlightRequests(t *testing.T) {
	hub, _ := newTestBookHub(t, true)
	hub.SetPoolPolicy(2, 0) // main + 1 secondary book

	b1 := "00000000000000000000000000000031"
	b2 := "00000000000000000000000000000032"
	provisionTestBook(t, hub, b1)
	provisionTestBook(t, hub, b2)

	ctx := context.Background()
	d1, release1, err := hub.acquire(ctx, b1)
	if err != nil {
		t.Fatal(err)
	}

	// Opening b2 exceeds maxActive=2 and evicts b1 into draining state,
	// but d1 must stay usable until release1 is called.
	d2, release2, err := hub.acquire(ctx, b2)
	if err != nil {
		t.Fatal(err)
	}
	defer release2()
	if d2 == nil {
		t.Fatal("expected non-nil d2")
	}

	var one int
	if err := d1.RO.QueryRow("select 1").Scan(&one); err != nil || one != 1 {
		t.Fatalf("in-flight b1 DB was closed prematurely: one=%d err=%v", one, err)
	}

	// Once the in-flight request finishes, draining completes and closes d1.
	release1()
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if err := d1.RO.QueryRow("select 1").Scan(&one); err != nil {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("expected drained b1 DB to close after in-flight release")
}
