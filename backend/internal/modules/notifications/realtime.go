package notifications

import (
	"context"
	"fmt"
	"log"
	"strings"
	"sync"
	"time"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/httpx"
)

// Only wake-ups are coalesced in memory. All work is owned by notification_jobs.
type Engine struct {
	db    *db.DB
	async bool
	wake  chan struct{}
	wg    sync.WaitGroup
	ctx   context.Context
	stop  context.CancelFunc
}

var (
	activeMu      sync.RWMutex
	activeEngines = make(map[*db.DB]*Engine)
)

func NewEngine(d *db.DB, async bool) *Engine {
	ctx, stop := context.WithCancel(context.Background())
	e := &Engine{db: d, async: async, wake: make(chan struct{}, 1), ctx: ctx, stop: stop}
	activeMu.Lock()
	activeEngines[d] = e
	if async {
		e.wg.Go(e.runAsync)
	}
	activeMu.Unlock()
	return e
}

// Only invoke non-blocking wake-ups while the worker is active.
func (e *Engine) submit(fn func()) {
	if e.ctx.Err() == nil {
		fn()
	}
}

func (e *Engine) runAsync() {
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	for {
		e.drain(e.ctx)
		select {
		case <-e.ctx.Done():
			return
		case <-e.wake:
		case <-ticker.C:
		}
	}
}

func (e *Engine) drain(ctx context.Context) {
	if err := processDueJobs(ctx, e.db); err != nil && e.ctx.Err() == nil {
		log.Printf("notification outbox: %v", err)
	}
}

func (e *Engine) Close() {
	if e == nil {
		return
	}
	activeMu.Lock()
	if activeEngines[e.db] == e {
		delete(activeEngines, e.db)
	}
	activeMu.Unlock()
	e.stop()
	e.wg.Wait()
}

func getEngineFor(d *db.DB) *Engine {
	activeMu.RLock()
	defer activeMu.RUnlock()
	return activeEngines[d]
}

// Wake is called only after commit. A stopped worker can recover on next start.
func Wake(d *db.DB) {
	e := getEngineFor(d)
	if e == nil {
		return
	}
	if !e.async {
		// In tests the same durable consumer runs inline.
		ctx, cancel := context.WithTimeout(e.ctx, 15*time.Second)
		defer cancel()
		e.drain(ctx)
		return
	}
	e.submit(func() {
		select {
		case e.wake <- struct{}{}:
		default:
		}
	})
}

func queue(c *httpx.C, job notificationJob) error {
	if c.DB == nil { // import previews
		return nil
	}
	saved, err := putJob(c.Q, c.Now, job)
	if err == nil && saved && c.Context != nil {
		d := c.DB
		c.OnCommit(func() { Wake(d) })
	}
	return err
}

func QueueStockZero(c *httpx.C, itemID int64, itemName string) error {
	return queue(c, notificationJob{
		EventKey: fmt.Sprintf("realtime_stock_zero:%d", itemID), Event: "inventory_expiry",
		Title: "库存归零提醒 · " + itemName, Body: fmt.Sprintf("物品「%s」库存已归零，已自动加入待买清单。", itemName),
	})
}

func QueueRecurring(c *httpx.C, line string) error {
	job := notificationJob{
		EventKey: "realtime_recurring:" + c.Today(), Event: "daily_summary|liability_due",
		Body: strings.Join(strings.Fields(line), " "),
	}
	// Give successive per-entry commits time to append to the daily summary.
	if e := getEngineFor(c.DB); e != nil && e.async {
		job.NextAttempt = time.Now().UTC().Add(3 * time.Second).Format(time.RFC3339)
	}
	return queue(c, job)
}
