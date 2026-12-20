package auth

import (
	"math"
	"sync"
	"time"
)

const maxBuckets = 2048

type failureBucket struct {
	hits []time.Time
}

// Limiter tracks authentication failures per client IP within a sliding window.
type Limiter struct {
	mu          sync.Mutex
	maxFailures int
	window      time.Duration
	buckets     map[string]*failureBucket
}

func NewLimiter(maxFailures int, window time.Duration) *Limiter {
	if maxFailures <= 0 {
		maxFailures = 5
	}
	if window <= 0 {
		window = 5 * time.Minute
	}
	return &Limiter{
		maxFailures: maxFailures,
		window:      window,
		buckets:     map[string]*failureBucket{},
	}
}

func (l *Limiter) pruneLocked(now time.Time) {
	cutoff := now.Add(-l.window)
	for ip, b := range l.buckets {
		keep := b.hits[:0]
		for _, ts := range b.hits {
			if ts.After(cutoff) {
				keep = append(keep, ts)
			}
		}
		if len(keep) == 0 {
			delete(l.buckets, ip)
		} else {
			b.hits = keep
		}
	}
}

func (l *Limiter) Check(ip string, now time.Time) (int, bool) {
	if l == nil {
		return 0, false
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	b := l.buckets[ip]
	if b == nil {
		return 0, false
	}
	cutoff := now.Add(-l.window)
	keep := b.hits[:0]
	for _, ts := range b.hits {
		if ts.After(cutoff) {
			keep = append(keep, ts)
		}
	}
	if len(keep) == 0 {
		delete(l.buckets, ip)
		return 0, false
	}
	b.hits = keep
	if len(b.hits) < l.maxFailures {
		return 0, false
	}
	wait := b.hits[0].Add(l.window).Sub(now)
	if wait < time.Second {
		return 1, true
	}
	return int(math.Ceil(wait.Seconds())), true
}

func (l *Limiter) RecordFailure(ip string, now time.Time) {
	if l == nil {
		return
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	if len(l.buckets) >= maxBuckets {
		l.pruneLocked(now)
		if len(l.buckets) >= maxBuckets {
			for k := range l.buckets {
				delete(l.buckets, k)
				break
			}
		}
	}
	b := l.buckets[ip]
	if b == nil {
		b = &failureBucket{}
		l.buckets[ip] = b
	}
	cutoff := now.Add(-l.window)
	keep := b.hits[:0]
	for _, ts := range b.hits {
		if ts.After(cutoff) {
			keep = append(keep, ts)
		}
	}
	b.hits = append(keep, now)
}

func (l *Limiter) Reset(ip string) {
	if l == nil {
		return
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	delete(l.buckets, ip)
}
