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
	inFlight   int
	draining   bool
	drained    chan struct{}
}

type bookOpening struct {
	done  chan struct{}
	store *db.DB
	err   error
}

type BookHub struct {
	root              *db.DB
	key               auth.Key
	worker            bool
	ctx               context.Context
	stop              context.CancelFunc
	bgCtx             context.Context
	bgStop            context.CancelFunc
	wg                sync.WaitGroup
	bgWG              sync.WaitGroup
	mu                sync.Mutex
	active            map[string]*bookRuntime
	opening           map[string]*bookOpening
	verified          map[string]bool
	maxActive         int
	idleTTL           time.Duration
	seq               uint64
	nowFn             func() time.Time
	paused            bool
	disableAutoResume bool
	onRecurring       func(bookID string, created int)
}

func NewBookHub(root *db.DB, key auth.Key, worker bool) *BookHub {
	ctx, stop := context.WithCancel(context.Background())
	bgCtx, bgStop := context.WithCancel(ctx)
	h := &BookHub{
		root:      root,
		key:       key,
		worker:    worker,
		ctx:       ctx,
		stop:      stop,
		bgCtx:     bgCtx,
		bgStop:    bgStop,
		active:    map[string]*bookRuntime{},
		opening:   map[string]*bookOpening{},
		verified:  map[string]bool{},
		maxActive: defaultMaxActiveBooks,
		idleTTL:   defaultBookIdleTTL,
		nowFn:     time.Now,
	}
	h.start("main", root)
	if worker {
		h.bgWG.Go(func() { h.resumeLoop(bgCtx) })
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
	var syncStop []*bookRuntime
	h.mu.Lock()
	if h.ctx.Err() == nil {
		h.maxActive = maxActive
		h.idleTTL = idleTTL
		syncStop = h.scheduleStopLocked(h.evictLocked(""))
	}
	h.mu.Unlock()
	if len(syncStop) > 0 {
		defer h.wg.Done()
		for _, r := range syncStop {
			h.stopRuntime(r)
		}
	}
}

// EvictIdle closes all non-main book runtimes that have exceeded idleTTL.
func (h *BookHub) EvictIdle() int {
	var evictedCount int
	var syncStop []*bookRuntime
	h.mu.Lock()
	if h.ctx.Err() == nil && h.idleTTL > 0 {
		evicted := h.evictIdleLocked("")
		evictedCount = len(evicted)
		syncStop = h.scheduleStopLocked(evicted)
	}
	h.mu.Unlock()
	if len(syncStop) > 0 {
		defer h.wg.Done()
		for _, r := range syncStop {
			h.stopRuntime(r)
		}
	}
	return evictedCount
}

func (h *BookHub) resumeLoop(ctx context.Context) {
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
			if ctx.Err() != nil {
				return
			}
			if _, err := h.open(ctx, b.ID); err != nil {
				retry = true
				log.Print("books: unable to start a scheduler")
			}
		}
		delay := 15 * time.Minute
		if retry {
			delay = time.Minute
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(delay):
		}
	}
}

// start is called before publication or with mu held.
func (h *BookHub) start(id string, store *db.DB) *bookRuntime {
	runWorker := h.worker && !h.paused && h.bgCtx != nil
	var cancel context.CancelFunc
	r := &bookRuntime{
		store:      store,
		engine:     notifications.NewEngine(store, runWorker),
		lastAccess: h.now(),
		accessSeq:  h.nextSeq(),
	}
	if runWorker {
		var rtCtx context.Context
		rtCtx, cancel = context.WithCancel(h.bgCtx)
		r.cancel = cancel
		done := make(chan struct{})
		r.done = done
		h.bgWG.Go(func() {
			defer close(done)
			notifications.StartScheduler(rtCtx, store, h.recurringStep(id))
		})
	}
	h.active[id] = r
	return r
}

func (h *BookHub) makeReleaser(r *bookRuntime) func() {
	var once sync.Once
	return func() {
		once.Do(func() {
			h.mu.Lock()
			r.inFlight--
			if r.draining && r.inFlight == 0 && r.drained != nil {
				close(r.drained)
			}
			h.mu.Unlock()
		})
	}
}

// scheduleStopLocked starts async draining stops for runtimes with in-flight
// requests and returns idle runtimes to be stopped synchronously by the caller.
func (h *BookHub) scheduleStopLocked(evicted []*bookRuntime) []*bookRuntime {
	var syncStop []*bookRuntime
	for _, r := range evicted {
		if r.drained != nil {
			h.wg.Add(1)
			go func(rt *bookRuntime) {
				defer h.wg.Done()
				h.stopRuntime(rt)
			}(r)
		} else {
			syncStop = append(syncStop, r)
		}
	}
	if len(syncStop) > 0 {
		h.wg.Add(1)
	}
	return syncStop
}

func (h *BookHub) stopRuntime(r *bookRuntime) {
	if r.drained != nil {
		<-r.drained
	}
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

func (h *BookHub) markDrainingLocked(r *bookRuntime) {
	r.draining = true
	if r.inFlight > 0 && r.drained == nil {
		r.drained = make(chan struct{})
	}
}

// evictIdleLocked removes idle secondary runtimes while h.mu is held.
func (h *BookHub) evictIdleLocked(keepID string) []*bookRuntime {
	if h.idleTTL <= 0 {
		return nil
	}
	now := h.now()
	var evicted []*bookRuntime
	for id, r := range h.active {
		if id == "main" || id == keepID || r.inFlight > 0 {
			continue
		}
		if now.Sub(r.lastAccess) >= h.idleTTL {
			h.markDrainingLocked(r)
			evicted = append(evicted, r)
			delete(h.active, id)
		}
	}
	return evicted
}

// evictLocked removes idle runtimes first, then LRU secondary runtimes until
// len(h.active) <= h.maxActive. The "main" runtime is never evicted.
func (h *BookHub) evictLocked(keepID string) []*bookRuntime {
	evicted := h.evictIdleLocked(keepID)
	if h.maxActive <= 0 {
		return evicted
	}
	for len(h.active) > h.maxActive {
		var victimID string
		var victim *bookRuntime
		// Prefer evicting idle (inFlight == 0) runtimes first; only drain an
		// active runtime if every secondary runtime currently has in-flight work.
		for _, allowInFlight := range []bool{false, true} {
			for id, r := range h.active {
				if id == "main" || id == keepID {
					continue
				}
				if !allowInFlight && r.inFlight > 0 {
					continue
				}
				if victim == nil || r.lastAccess.Before(victim.lastAccess) ||
					(r.lastAccess.Equal(victim.lastAccess) && r.accessSeq < victim.accessSeq) {
					victimID = id
					victim = r
				}
			}
			if victim != nil {
				break
			}
		}
		if victim == nil {
			break
		}
		h.markDrainingLocked(victim)
		evicted = append(evicted, victim)
		delete(h.active, victimID)
	}
	return evicted
}

func (h *BookHub) Close() {
	h.mu.Lock()
	h.stop()
	if h.bgStop != nil {
		h.bgStop()
		h.bgStop = nil
	}
	remaining := make([]*bookRuntime, 0, len(h.active))
	for id, r := range h.active {
		h.markDrainingLocked(r)
		remaining = append(remaining, r)
		delete(h.active, id)
	}
	h.mu.Unlock()
	for _, r := range remaining {
		h.stopRuntime(r)
	}
	h.wg.Wait()
	h.bgWG.Wait()
}

func (h *BookHub) open(ctx context.Context, id string) (*db.DB, error) {
	store, release, err := h.acquire(ctx, id)
	if err != nil {
		return nil, err
	}
	release()
	return store, nil
}

func (h *BookHub) acquire(ctx context.Context, id string) (*db.DB, func(), error) {
	if id == "main" {
		return h.root, func() {}, nil
	}
	for {
		h.mu.Lock()
		if err := h.ctx.Err(); err != nil {
			h.mu.Unlock()
			return nil, nil, err
		}
		if r, ok := h.active[id]; ok && !r.draining {
			r.inFlight++
			r.lastAccess = h.now()
			r.accessSeq = h.nextSeq()
			release := h.makeReleaser(r)
			h.mu.Unlock()
			return r.store, release, nil
		}
		if inflight, ok := h.opening[id]; ok {
			h.mu.Unlock()
			select {
			case <-inflight.done:
				if inflight.err != nil {
					return nil, nil, inflight.err
				}
				continue
			case <-ctx.Done():
				return nil, nil, ctx.Err()
			case <-h.ctx.Done():
				return nil, nil, h.ctx.Err()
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

		var syncStop []*bookRuntime
		var release func()
		h.mu.Lock()
		delete(h.opening, id)
		if err != nil {
			inflight.err = err
			close(inflight.done)
			h.mu.Unlock()
			return nil, nil, err
		}
		if h.ctx.Err() != nil {
			inflight.err = h.ctx.Err()
			close(inflight.done)
			h.mu.Unlock()
			_ = d.Close()
			return nil, nil, inflight.err
		}
		h.verified[id] = true
		r := h.start(id, d)
		r.inFlight++
		release = h.makeReleaser(r)
		syncStop = h.scheduleStopLocked(h.evictLocked(id))
		inflight.store = d
		close(inflight.done)
		h.mu.Unlock()

		if len(syncStop) > 0 {
			defer h.wg.Done()
			for _, rt := range syncStop {
				h.stopRuntime(rt)
			}
		}
		return d, release, nil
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
