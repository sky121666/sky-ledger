package webhooks

import (
	"context"
	"strings"
	"sync"
)

type recordKey struct {
	book, kind, source, value string
}

// Serialize only overlapping text requests in this router, through commit.
// Waiters still run their own authentication and conflict checks. No token,
// parsed text or response is shared between requests.
type pendingRecords struct {
	mu     sync.Mutex
	active map[recordKey]chan struct{}
}

func (p *pendingRecords) acquire(ctx context.Context, book string, in QuickRecordInput, header string) (func(), bool, error) {
	var keys []recordKey
	for _, key := range []string{strings.TrimSpace(in.ClientKey), header} {
		if key != "" {
			keys = append(keys, recordKey{book, "client", "", key})
		}
	}
	if ref := strings.TrimSpace(in.ExternalRef); ref != "" {
		keys = append(keys, recordKey{book, "external", strings.ToLower(strings.TrimSpace(in.ExternalSource)), ref})
	}
	if len(keys) == 0 {
		return func() {}, false, nil
	}
	waited := false
	for {
		p.mu.Lock()
		var busy chan struct{}
		for _, k := range keys {
			if busy = p.active[k]; busy != nil {
				break
			}
		}
		if busy == nil {
			done := make(chan struct{})
			for _, k := range keys {
				p.active[k] = done
			}
			p.mu.Unlock()
			return func() {
				p.mu.Lock()
				for _, k := range keys {
					delete(p.active, k)
				}
				close(done)
				p.mu.Unlock()
			}, waited, nil
		}
		p.mu.Unlock()
		select {
		case <-ctx.Done():
			return nil, false, ctx.Err()
		case <-busy:
			waited = true
		}
	}
}
