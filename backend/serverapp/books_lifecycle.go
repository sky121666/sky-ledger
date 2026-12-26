package serverapp

import (
	"context"
	"time"

	"sky-ledger/internal/modules/ledger"
	"sky-ledger/internal/modules/notifications"
	"sky-ledger/internal/platform/db"
)

// Pause stops background schedulers, notification engines, and evicts all
// secondary book runtimes so the process can safely suspend on mobile OSes.
func (h *BookHub) Pause(ctx context.Context) error {
	if h == nil {
		return nil
	}
	if ctx == nil {
		ctx = context.Background()
	}
	h.mu.Lock()
	if h.ctx.Err() != nil || h.paused {
		h.mu.Unlock()
		return nil
	}
	h.paused = true
	bgStop := h.bgStop
	h.bgStop = nil

	var mainCancel context.CancelFunc
	var mainDone chan struct{}
	var mainEngine *notifications.Engine
	var secondary []*bookRuntime
	for id, r := range h.active {
		if id == "main" {
			mainCancel = r.cancel
			mainDone = r.done
			mainEngine = r.engine
			r.cancel = nil
			r.done = nil
			r.engine = nil
			continue
		}
		h.markDrainingLocked(r)
		secondary = append(secondary, r)
		delete(h.active, id)
	}
	h.mu.Unlock()

	if bgStop != nil {
		bgStop()
	}
	if mainCancel != nil {
		mainCancel()
	}
	if mainDone != nil {
		select {
		case <-mainDone:
		case <-ctx.Done():
		}
	}
	if mainEngine != nil {
		mainEngine.Close()
	}
	for _, r := range secondary {
		h.stopRuntime(r)
	}

	done := make(chan struct{})
	go func() {
		h.bgWG.Wait()
		close(done)
	}()
	select {
	case <-done:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

// Resume restarts main book background workers after Pause and triggers a
// catch-up pass for due recurring transactions.
func (h *BookHub) Resume() {
	if h == nil {
		return
	}
	h.mu.Lock()
	if h.ctx.Err() != nil || !h.paused {
		h.mu.Unlock()
		return
	}
	h.paused = false
	bgCtx, bgStop := context.WithCancel(h.ctx)
	h.bgCtx = bgCtx
	h.bgStop = bgStop

	if mainRT, ok := h.active["main"]; ok {
		mainRT.engine = notifications.NewEngine(h.root, h.worker)
		if h.worker {
			rtCtx, cancel := context.WithCancel(bgCtx)
			done := make(chan struct{})
			mainRT.cancel = cancel
			mainRT.done = done
			h.bgWG.Go(func() {
				defer close(done)
				notifications.StartScheduler(rtCtx, h.root, h.recurringStep("main"))
			})
		}
	}
	if h.worker {
		h.bgWG.Go(func() {
			if bgCtx.Err() != nil {
				return
			}
			n, err := ledger.RunDueRecurring(bgCtx, h.root, h.now())
			if err == nil && n > 0 && h.onRecurring != nil {
				h.onRecurring("main", n)
			}
		})
		if !h.disableAutoResume {
			h.bgWG.Go(func() { h.resumeLoop(bgCtx) })
		}
	}
	h.mu.Unlock()
}

func (h *BookHub) recurringStep(bookID string) func(context.Context, *db.DB, time.Time) {
	return func(ctx context.Context, d *db.DB, now time.Time) {
		n, err := ledger.RunDueRecurring(ctx, d, now)
		if err == nil && n > 0 && h.onRecurring != nil {
			h.onRecurring(bookID, n)
		}
	}
}
