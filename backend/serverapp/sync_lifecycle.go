package serverapp

import (
	"context"
	"strings"
)

func (e *localSyncEngine) Start() {
	e.lifecycleMu.Lock()
	defer e.lifecycleMu.Unlock()
	if e.closed || e.loopCancel != nil {
		return
	}
	e.paused = false
	e.startLoopLocked(false)
}

func (e *localSyncEngine) startLoopLocked(immediate bool) {
	loopCtx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	e.loopCancel = cancel
	e.loopDone = done
	go func() {
		defer close(done)
		e.loop(loopCtx, immediate)
	}()
}

// Pause stops background timers, cancels any in-flight sync HTTP request
// (without aborting committed/active DB transactions), waits for syncMu,
// and persists local_sync_state.json.
func (e *localSyncEngine) Pause(ctx context.Context) error {
	if e == nil {
		return nil
	}
	if ctx == nil {
		ctx = context.Background()
	}
	e.lifecycleMu.Lock()
	if e.closed || e.paused {
		e.lifecycleMu.Unlock()
		return nil
	}
	e.paused = true
	cancel := e.loopCancel
	done := e.loopDone
	e.loopCancel = nil
	e.loopDone = nil
	e.lifecycleMu.Unlock()

	if cancel != nil {
		cancel()
	}
	if done != nil {
		select {
		case <-done:
		case <-ctx.Done():
			return ctx.Err()
		}
	}

	e.syncMu.Lock()
	e.stateMu.RLock()
	st := e.state.clone()
	e.stateMu.RUnlock()
	var saveErr error
	if e.dataDir != "" && (st.configured() || st.Enabled || st.LastSyncedAt != "") {
		saveErr = saveLocalSyncState(e.dataDir, st)
	}
	e.syncMu.Unlock()
	return saveErr
}

// Resume restarts the background sync loop with reset backoff and triggers an
// immediate incremental sync pass if enabled and configured.
func (e *localSyncEngine) Resume() {
	if e == nil {
		return
	}
	e.lifecycleMu.Lock()
	defer e.lifecycleMu.Unlock()
	if e.closed || !e.paused {
		return
	}
	e.paused = false
	e.startLoopLocked(true)
}

func (e *localSyncEngine) Close() {
	if e == nil {
		return
	}
	e.lifecycleMu.Lock()
	e.closed = true
	e.paused = true
	cancel := e.loopCancel
	done := e.loopDone
	e.loopCancel = nil
	e.loopDone = nil
	e.lifecycleMu.Unlock()

	if cancel != nil {
		cancel()
	}
	if done != nil {
		<-done
	}
}

func (e *localSyncEngine) emitStatus(ctx context.Context, st localSyncState, syncing bool) LocalSyncStatus {
	status := e.buildStatus(ctx, st, syncing)
	if e.events != nil {
		e.events.Emit(EventLocalSyncStatus, status.BookID, status)
	}
	return status
}

func (e *localSyncEngine) emitPulled(bookID string, pulled int) {
	if pulled <= 0 {
		return
	}
	bookID = strings.TrimSpace(bookID)
	if bookID == "" {
		bookID = "main"
	}
	if e.events != nil {
		e.events.Emit(EventLedgerChanged, bookID, map[string]any{
			"source": "local-sync",
			"pulled": pulled,
		})
	}
	if e.onPulled != nil {
		e.onPulled(bookID, pulled)
	}
}
