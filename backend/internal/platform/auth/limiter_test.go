package auth

import (
	"fmt"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestTakeAtomicSlidingWindow(t *testing.T) {
	now := time.Unix(1000, 0)
	lim := NewLimiter(7, 10*time.Second)
	var accepted, blocked atomic.Int32
	start := make(chan struct{})
	var wg sync.WaitGroup
	for range 128 {
		wg.Go(func() {
			<-start
			wait, denied := lim.Take("a", now)
			switch {
			case !denied && wait == 0:
				accepted.Add(1)
			case denied && wait == 10:
				blocked.Add(1)
			default:
				t.Errorf("unexpected take result: %d %v", wait, denied)
			}
		})
	}
	close(start)
	wg.Wait()
	if accepted.Load() != 7 || blocked.Load() != 121 {
		t.Fatalf("accepted %d, blocked %d", accepted.Load(), blocked.Load())
	}
	if wait, denied := lim.Take("a", now.Add(9400*time.Millisecond)); !denied || wait != 1 {
		t.Fatalf("wait %d denied %v", wait, denied)
	}
	if len(lim.buckets["a"].hits) != 7 {
		t.Fatal("blocked requests were counted")
	}
	if _, denied := lim.Take("b", now); denied {
		t.Fatal("unrelated key was blocked")
	}
	for range 7 {
		if _, denied := lim.Take("a", now.Add(10*time.Second)); denied {
			t.Fatal("rejected calls extended the window")
		}
	}
	lim.Reset("a")
	lim.RecordFailure("a", now)
	if wait, denied := lim.Check("a", now); wait != 0 || denied {
		t.Fatal("Check changed the quota")
	}
	if len(lim.buckets["a"].hits) != 1 {
		t.Fatal("unexpected usage after reset")
	}
}

func TestTakeBoundedBucketsAndNil(t *testing.T) {
	var disabled *Limiter
	now := time.Unix(2000, 0)
	if wait, blocked := disabled.Take("a", now); wait != 0 || blocked {
		t.Fatal("nil limiter should be a no-op")
	}
	lim := NewLimiter(2, time.Minute)
	for i := range maxBuckets {
		lim.Take(fmt.Sprint(i), now)
	}
	lim.Take("0", now)
	if len(lim.buckets) != maxBuckets || len(lim.buckets["0"].hits) != 2 {
		t.Fatal("existing key evicted an active bucket")
	}
	lim.Take("new", now)
	if len(lim.buckets) != maxBuckets {
		t.Fatal("bucket cap exceeded")
	}
	lim.Take("after", now.Add(time.Minute))
	if len(lim.buckets) != 1 {
		t.Fatal("expired buckets survived pruning")
	}
}
