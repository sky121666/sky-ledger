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

// Each runtime owns a stable pair of connection pools. A request can select
// a runtime but cannot change another request's database or scheduler.
type bookRuntime struct {
	store  *db.DB
	engine *notifications.Engine
}

type BookHub struct {
	root   *db.DB
	key    auth.Key
	worker bool
	ctx    context.Context
	stop   context.CancelFunc
	wg     sync.WaitGroup
	mu     sync.Mutex
	active map[string]bookRuntime
}

func NewBookHub(root *db.DB, key auth.Key, worker bool) *BookHub {
	ctx, stop := context.WithCancel(context.Background())
	h := &BookHub{root: root, key: key, worker: worker, ctx: ctx, stop: stop, active: map[string]bookRuntime{}}
	h.start("main", root)
	if worker {
		h.wg.Go(h.resume)
	}
	return h
}

func (h *BookHub) resume() {
	// Start recurring entries and notices even for books nobody has visited
	// since restarting. Retry unavailable stores without disabling healthy ones.
	for {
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
	h.active[id] = bookRuntime{store, notifications.NewEngine(store, h.worker)}
	if h.worker {
		h.wg.Go(func() {
			notifications.StartScheduler(h.ctx, store, func(ctx context.Context, d *db.DB, now time.Time) {
				_, _ = ledger.RunDueRecurring(ctx, d, now)
			})
		})
	}
}

func (h *BookHub) Close() {
	h.mu.Lock()
	h.stop()
	h.mu.Unlock()
	h.wg.Wait()
	for _, r := range h.active {
		r.engine.Close()
		if r.store != h.root {
			_ = r.store.Close()
		}
	}
}

func (h *BookHub) open(ctx context.Context, id string) (*db.DB, error) {
	if id == "main" {
		return h.root, nil
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	if err := h.ctx.Err(); err != nil {
		return nil, err
	}
	if r, ok := h.active[id]; ok {
		return r.store, nil
	}
	d, err := db.OpenBook(ctx, h.root, id, false)
	if err != nil {
		return nil, err
	}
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
		return nil, err
	}
	h.start(id, d)
	return d, nil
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
