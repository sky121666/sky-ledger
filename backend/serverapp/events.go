package serverapp

import (
	"strconv"
	"strings"
	"sync"
	"time"

	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"

	"github.com/gin-gonic/gin"
)

const (
	EventLocalSyncStatus = "local-sync:status"
	EventLedgerChanged   = "ledger:changed"
	EventPendingShare    = "ledger:pending-share"
	EventQuickAdd        = "ledger:quick-add"

	defaultEventRingCapacity = 32
)

type LocalEvent struct {
	Seq     uint64 `json:"seq"`
	Type    string `json:"type"`
	BookID  string `json:"book_id,omitempty"`
	Payload any    `json:"payload,omitempty"`
	At      string `json:"at"`
}

type LocalEventsResponse struct {
	LatestSeq uint64       `json:"latest_seq"`
	Events    []LocalEvent `json:"events"`
}

type eventRing struct {
	mu      sync.Mutex
	buf     []LocalEvent
	head    int
	count   int
	seq     uint64
	onEvent func(LocalEvent)
}

func newEventRing(capacity int, onEvent func(LocalEvent)) *eventRing {
	if capacity <= 0 {
		capacity = defaultEventRingCapacity
	}
	return &eventRing{
		buf:     make([]LocalEvent, capacity),
		onEvent: onEvent,
	}
}

func (r *eventRing) Emit(eventType, bookID string, payload any) LocalEvent {
	if r == nil {
		return LocalEvent{}
	}
	r.mu.Lock()
	r.seq++
	ev := LocalEvent{
		Seq:     r.seq,
		Type:    eventType,
		BookID:  bookID,
		Payload: payload,
		At:      time.Now().UTC().Format(time.RFC3339),
	}
	capN := len(r.buf)
	if r.count < capN {
		idx := (r.head + r.count) % capN
		r.buf[idx] = ev
		r.count++
	} else {
		r.buf[r.head] = ev
		r.head = (r.head + 1) % capN
	}
	cb := r.onEvent
	r.mu.Unlock()
	if cb != nil {
		cb(ev)
	}
	return ev
}

func (r *eventRing) Since(sinceSeq uint64) LocalEventsResponse {
	if r == nil {
		return LocalEventsResponse{LatestSeq: 0, Events: []LocalEvent{}}
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	out := make([]LocalEvent, 0, r.count)
	capN := len(r.buf)
	for i := range r.count {
		ev := r.buf[(r.head+i)%capN]
		if ev.Seq > sinceSeq {
			out = append(out, ev)
		}
	}
	return LocalEventsResponse{
		LatestSeq: r.seq,
		Events:    out,
	}
}

func registerLocalEventRoutes(r *gin.Engine, books *BookHub, events *eventRing) {
	a := httpx.API{
		RouterGroup: r.Group("/api/v1", books.guard),
		DB:          books.root,
		Scope: func(c *httpx.C) error {
			return books.key.Valid(c.Context, books.root.RO)
		},
	}
	a = a.ReadOnly()
	a.Route("GET", "/local/events", func(c *httpx.C) (any, error) {
		raw := strings.TrimSpace(c.Query("since_seq"))
		var since uint64
		if raw != "" {
			v, err := strconv.ParseUint(raw, 10, 64)
			if err != nil {
				return nil, errs.BadRequest("since_seq 参数无效")
			}
			since = v
		}
		if events == nil {
			return LocalEventsResponse{LatestSeq: 0, Events: []LocalEvent{}}, nil
		}
		return events.Since(since), nil
	})
}
