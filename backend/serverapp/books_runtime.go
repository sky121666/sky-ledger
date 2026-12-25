package serverapp

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"sync"
	"time"

	"sky-ledger/internal/modules/ai"
	"sky-ledger/internal/modules/catalog"
	"sky-ledger/internal/modules/identity"
	"sky-ledger/internal/modules/ledger"
	"sky-ledger/internal/modules/notifications"
	"sky-ledger/internal/platform/auth"
	"sky-ledger/internal/platform/db"
)

const (
	defaultMaxActiveBooks = 32
	defaultBookIdleTTL    = 30 * time.Minute
)

// Each runtime owns a stable pair of connection pools. A request can select
// a runtime but cannot change another request's database or scheduler.
type bookRuntime struct {
	store      *db.DB
	engine     *notifications.Engine
	cancel     context.CancelFunc
	done       chan struct{}
	lastAccess time.Time
	accessSeq  uint64
}

type bookOpening struct {
	done  chan struct{}
	store *db.DB
	err   error
}

type BookHub struct {
	root      *db.DB
	key       auth.Key
	worker    bool
	ctx       context.Context
	stop      context.CancelFunc
	wg        sync.WaitGroup
	mu        sync.Mutex
	active    map[string]bookRuntime
	opening   map[string]*bookOpening
	verified  map[string]bool
	maxActive int
	idleTTL   time.Duration
	seq       uint64
	nowFn     func() time.Time
}

func NewBookHub(root *db.DB, key auth.Key, worker bool) *BookHub {
	ctx, stop := context.WithCancel(context.Background())
	h := &BookHub{
		root:      root,
		key:       key,
		worker:    worker,
		ctx:       ctx,
		stop:      stop,
		active:    map[string]bookRuntime{},
		opening:   map[string]*bookOpening{},
		verified:  map[string]bool{},
		maxActive: defaultMaxActiveBooks,
		idleTTL:   defaultBookIdleTTL,
		nowFn:     time.Now,
	}
	h.start("main", root)
	if worker {
		h.wg.Go(h.resume)
	}
	return h
}

func (h *BookHub) now() time.Time {
	if h.nowFn != nil {
		return h.nowFn()
	}
	return time.Now()
}

func (h *BookHub) nextSeq() uint64 {
	h.seq++
	return h.seq
}

// SetPoolPolicy updates the active runtime cap (including "main", <=0 disables)
// and idle TTL (<=0 disables), evicting excess or idle secondary books.
func (h *BookHub) SetPoolPolicy(maxActive int, idleTTL time.Duration) {
	var evicted []bookRuntime
	h.mu.Lock()
	if h.ctx.Err() == nil {
		h.maxActive = maxActive
		h.idleTTL = idleTTL
		evicted = h.evictLocked("")
		if len(evicted) > 0 {
			h.wg.Add(1)
		}
	}
	h.mu.Unlock()
	if len(evicted) > 0 {
		defer h.wg.Done()
		for _, r := range evicted {
			h.stopRuntime(r)
		}
	}
}

// EvictIdle closes all non-main book runtimes that have exceeded idleTTL.
func (h *BookHub) EvictIdle() int {
	var evicted []bookRuntime
	h.mu.Lock()
	if h.ctx.Err() == nil && h.idleTTL > 0 {
		evicted = h.evictIdleLocked("")
		if len(evicted) > 0 {
			h.wg.Add(1)
		}
	}
	h.mu.Unlock()
	if len(evicted) > 0 {
		defer h.wg.Done()
		for _, r := range evicted {
			h.stopRuntime(r)
		}
	}
	return len(evicted)
}

func (h *BookHub) resume() {
	// Start recurring entries and notices even for books nobody has visited
	// since restarting. Retry unavailable stores without disabling healthy ones.
	for {
		h.EvictIdle()
		items, err := db.Select[book](h.root.RO, "select id from books")
		retry := err != nil
		if err != nil {
			log.Print("books: unable to load scheduler list")
		}
		for _, b := range items {
			if h.ctx.Err() != nil {
				return
			}
			if _, err := h.open(h.ctx, b.ID); err != nil {
				retry = true
				log.Print("books: unable to start a scheduler")
			}
		}
		delay := 15 * time.Minute
		if retry {
			delay = time.Minute
		}
		select {
		case <-h.ctx.Done():
			return
		case <-time.After(delay):
		}
	}
}

// start is called before publication or with mu held.
func (h *BookHub) start(id string, store *db.DB) {
	rtCtx, cancel := context.WithCancel(h.ctx)
	r := bookRuntime{
		store:      store,
		engine:     notifications.NewEngine(store, h.worker),
		cancel:     cancel,
		lastAccess: h.now(),
		accessSeq:  h.nextSeq(),
	}
	if h.worker {
		done := make(chan struct{})
		r.done = done
		h.wg.Go(func() {
			defer close(done)
			notifications.StartScheduler(rtCtx, store, func(ctx context.Context, d *db.DB, now time.Time) {
				_, _ = ledger.RunDueRecurring(ctx, d, now)
			})
		})
	}
	h.active[id] = r
}

func (h *BookHub) stopRuntime(r bookRuntime) {
	if r.cancel != nil {
		r.cancel()
	}
	if r.done != nil {
		<-r.done
	}
	r.engine.Close()
	if r.store != h.root {
		_ = r.store.Close()
	}
}

// evictIdleLocked removes idle secondary runtimes while h.mu is held.
func (h *BookHub) evictIdleLocked(keepID string) []bookRuntime {
	if h.idleTTL <= 0 {
		return nil
	}
	now := h.now()
	var evicted []bookRuntime
	for id, r := range h.active {
		if id == "main" || id == keepID {
			continue
		}
		if now.Sub(r.lastAccess) >= h.idleTTL {
			evicted = append(evicted, r)
			delete(h.active, id)
		}
	}
	return evicted
}

// evictLocked removes idle runtimes first, then LRU secondary runtimes until
// len(h.active) <= h.maxActive. The "main" runtime is never evicted.
func (h *BookHub) evictLocked(keepID string) []bookRuntime {
	evicted := h.evictIdleLocked(keepID)
	if h.maxActive <= 0 {
		return evicted
	}
	for len(h.active) > h.maxActive {
		var victimID string
		var victim bookRuntime
		found := false
		for id, r := range h.active {
			if id == "main" || id == keepID {
				continue
			}
			if !found || r.lastAccess.Before(victim.lastAccess) ||
				(r.lastAccess.Equal(victim.lastAccess) && r.accessSeq < victim.accessSeq) {
				victimID = id
				victim = r
				found = true
			}
		}
		if !found {
			break
		}
		evicted = append(evicted, victim)
		delete(h.active, victimID)
	}
	return evicted
}

func (h *BookHub) Close() {
	h.mu.Lock()
	h.stop()
	remaining := make([]bookRuntime, 0, len(h.active))
	for id, r := range h.active {
		remaining = append(remaining, r)
		delete(h.active, id)
	}
	h.mu.Unlock()
	for _, r := range remaining {
		h.stopRuntime(r)
	}
	h.wg.Wait()
}

func (h *BookHub) open(ctx context.Context, id string) (*db.DB, error) {
	if id == "main" {
		return h.root, nil
	}
	for {
		h.mu.Lock()
		if err := h.ctx.Err(); err != nil {
			h.mu.Unlock()
			return nil, err
		}
		if r, ok := h.active[id]; ok {
			r.lastAccess = h.now()
			r.accessSeq = h.nextSeq()
			h.active[id] = r
			h.mu.Unlock()
			return r.store, nil
		}
		if inflight, ok := h.opening[id]; ok {
			h.mu.Unlock()
			select {
			case <-inflight.done:
				if inflight.err != nil {
					return nil, inflight.err
				}
				continue
			case <-ctx.Done():
				return nil, ctx.Err()
			case <-h.ctx.Done():
				return nil, h.ctx.Err()
			}
		}
		inflight := &bookOpening{done: make(chan struct{})}
		h.opening[id] = inflight
		alreadyVerified := h.verified[id]
		h.mu.Unlock()

		// Perform all DB opening, migration checks, and secret encryption outside h.mu.
		var d *db.DB
		var err error
		if alreadyVerified {
			d, err = db.OpenBookFast(ctx, h.root, id)
		} else {
			d, err = db.OpenBook(ctx, h.root, id, false)
			if err == nil {
				// A registered book is already initialized. Missing state is a storage
				// failure; do not silently initialize or serve the primary database.
				var ready bool
				if err = d.RO.QueryRowContext(ctx, "select exists(select 1 from preferences where id=1)").Scan(&ready); err == nil && !ready {
					err = errors.New("uninitialized book")
				}
				if err == nil {
					err = ai.EncryptPlaintextSecrets(ctx, d)
				}
				if err == nil {
					err = notifications.EncryptPlaintextSecrets(ctx, d)
				}
				if err != nil {
					_ = d.Close()
					d = nil
				}
			}
		}

		var evicted []bookRuntime
		h.mu.Lock()
		delete(h.opening, id)
		if err != nil {
			inflight.err = err
			close(inflight.done)
			h.mu.Unlock()
			return nil, err
		}
		if h.ctx.Err() != nil {
			inflight.err = h.ctx.Err()
			close(inflight.done)
			h.mu.Unlock()
			_ = d.Close()
			return nil, inflight.err
		}
		h.verified[id] = true
		h.start(id, d)
		evicted = h.evictLocked(id)
		if len(evicted) > 0 {
			h.wg.Add(1)
		}
		inflight.store = d
		close(inflight.done)
		h.mu.Unlock()

		if len(evicted) > 0 {
			defer h.wg.Done()
			for _, r := range evicted {
				h.stopRuntime(r)
			}
		}
		return d, nil
	}
}

// Provision before publishing the root metadata. Workers are started only
// after commit, so a failed insert or initialization cannot route any traffic.
func (h *BookHub) provision(ctx context.Context, q db.Query, id string) error {
	raw, err := json.Marshal(identity.DefaultPreferences())
	if err != nil {
		return err
	}
	initialize := func(tx *db.Tx) error {
		if _, e := tx.Exec("insert into preferences(id,body) values(1,?)", string(raw)); e != nil {
			return e
		}
		return catalog.Seed(tx)
	}
	if db.IsPostgres(q) {
		// Metadata, DDL and defaults commit together. The schema override
		// is transaction-local and no further primary queries run in it.
		tx, ok := q.(*db.Tx)
		if !ok {
			return errors.New("book creation requires a transaction")
		}
		if err = db.CreateBookForMigration(tx, id); err != nil {
			return err
		}
		return initialize(tx)
	}
	d, err := db.OpenBook(ctx, h.root, id, true)
	if err != nil {
		return err
	}
	defer d.Close()
	return d.WithTx(ctx, initialize)
}
