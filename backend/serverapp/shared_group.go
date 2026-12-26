package serverapp

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode"

	"sky-ledger/internal/modules/widgets"
)

const (
	widgetBundleFileName  = "widget_bundle_v2.json"
	pendingShareFileName  = "pending_share_v1.json"
	pendingSharesDirName  = "pending_shares"
	maxPendingShareLength = 2000
	widgetFlushDebounce   = 500 * time.Millisecond
)

type PendingShare struct {
	Text      string `json:"text"`
	CreatedAt string `json:"created_at"`
}

func sanitizeShareText(raw string, maxLen int) string {
	if maxLen <= 0 {
		return ""
	}
	s := strings.ReplaceAll(raw, "\r\n", "\n")
	s = strings.ReplaceAll(s, "\r", "\n")
	var b strings.Builder
	b.Grow(len(s))
	for _, r := range s {
		if r == '\n' || r == '\t' || !unicode.IsControl(r) {
			b.WriteRune(r)
		}
	}
	trimmed := strings.TrimSpace(b.String())
	runes := []rune(trimmed)
	if len(runes) > maxLen {
		return string(runes[:maxLen])
	}
	return trimmed
}

func writeAtomicFile(dir, name string, data []byte) error {
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	f, err := os.CreateTemp(dir, "."+name+"-*")
	if err != nil {
		return err
	}
	tmp := f.Name()
	defer os.Remove(tmp)
	if runtime.GOOS != "windows" {
		if err = f.Chmod(0600); err != nil {
			_ = f.Close()
			return err
		}
	}
	_, err = f.Write(data)
	if err == nil {
		err = f.Sync()
	}
	if err = errors.Join(err, f.Close()); err != nil {
		return err
	}
	return os.Rename(tmp, filepath.Join(dir, name))
}

func writeWidgetSnapshot(dir string, raw []byte) error {
	dir = strings.TrimSpace(dir)
	if dir == "" {
		return nil
	}
	if len(raw) == 0 {
		err := os.Remove(filepath.Join(dir, widgetBundleFileName))
		if errors.Is(err, os.ErrNotExist) {
			return nil
		}
		return err
	}
	return writeAtomicFile(dir, widgetBundleFileName, raw)
}

func consumePendingShareFile(path string) (PendingShare, bool) {
	claim := filepath.Join(filepath.Dir(path), "."+filepath.Base(path)+".consuming-"+rand.Text())
	if err := os.Rename(path, claim); err != nil {
		return PendingShare{}, false
	}
	defer os.Remove(claim)
	raw, err := os.ReadFile(claim)
	if err != nil {
		return PendingShare{}, false
	}
	var payload PendingShare
	if err := json.Unmarshal(raw, &payload); err != nil {
		return PendingShare{}, false
	}
	cleaned := sanitizeShareText(payload.Text, maxPendingShareLength)
	if cleaned == "" {
		return PendingShare{}, false
	}
	payload.Text = cleaned
	return payload, true
}

func consumePendingSharesFromDir(dir string) ([]PendingShare, error) {
	dir = strings.TrimSpace(dir)
	if dir == "" {
		return []PendingShare{}, nil
	}
	out := []PendingShare{}
	if p, ok := consumePendingShareFile(filepath.Join(dir, pendingShareFileName)); ok {
		out = append(out, p)
	}
	queueDir := filepath.Join(dir, pendingSharesDirName)
	entries, err := os.ReadDir(queueDir)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return out, nil
		}
		return out, err
	}
	names := make([]string, 0, len(entries))
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		name := entry.Name()
		if strings.HasPrefix(name, ".") || !strings.HasSuffix(name, ".json") {
			continue
		}
		names = append(names, name)
	}
	sort.Strings(names)
	for _, name := range names {
		if p, ok := consumePendingShareFile(filepath.Join(queueDir, name)); ok {
			out = append(out, p)
		}
	}
	return out, nil
}

type widgetSyncState struct {
	mu       sync.Mutex
	dirty    bool
	bookID   string
	timer    *time.Timer
	closed   bool
	debounce time.Duration
}

func (r *LocalRuntime) markWidgetDirty(bookID string) {
	if r == nil || (strings.TrimSpace(r.sharedGroupDir) == "" && r.onWidgetSync == nil) {
		return
	}
	if strings.TrimSpace(bookID) == "" {
		bookID = "main"
	}
	ws := &r.widgetSync
	ws.mu.Lock()
	defer ws.mu.Unlock()
	if ws.closed {
		return
	}
	ws.dirty = true
	ws.bookID = bookID
	delay := ws.debounce
	if delay <= 0 {
		delay = widgetFlushDebounce
	}
	if ws.timer != nil {
		ws.timer.Reset(delay)
		return
	}
	ws.timer = time.AfterFunc(delay, func() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = r.flushDirtyWidgetSnapshot(ctx)
	})
}

func (r *LocalRuntime) flushDirtyWidgetSnapshot(ctx context.Context) error {
	if r == nil {
		return nil
	}
	ws := &r.widgetSync
	ws.mu.Lock()
	if ws.timer != nil {
		ws.timer.Stop()
		ws.timer = nil
	}
	dirty := ws.dirty
	bookID := ws.bookID
	ws.mu.Unlock()
	if !dirty {
		return nil
	}
	return r.FlushWidgetSnapshot(ctx, bookID)
}

func (r *LocalRuntime) clearWidgetSnapshot() {
	if r == nil {
		return
	}
	ws := &r.widgetSync
	ws.mu.Lock()
	ws.dirty = false
	if ws.timer != nil {
		ws.timer.Stop()
		ws.timer = nil
	}
	ws.mu.Unlock()
	_ = writeWidgetSnapshot(r.sharedGroupDir, nil)
	if r.onWidgetSync != nil {
		r.onWidgetSync(nil)
	}
}

func (r *LocalRuntime) FlushWidgetSnapshot(ctx context.Context, bookID string) error {
	if r == nil || r.books == nil {
		return nil
	}
	if ctx == nil {
		ctx = context.Background()
	}
	bookID = strings.TrimSpace(bookID)
	if bookID == "" {
		bookID = "main"
	}
	store, release, err := r.books.acquire(ctx, bookID)
	if err != nil {
		return err
	}
	defer release()
	snap, err := widgets.BuildSnapshot(ctx, store, time.Now())
	if err != nil {
		return err
	}
	raw, err := json.Marshal(snap)
	if err != nil {
		return err
	}
	if err := writeWidgetSnapshot(r.sharedGroupDir, raw); err != nil {
		return err
	}
	ws := &r.widgetSync
	ws.mu.Lock()
	ws.dirty = false
	if ws.timer != nil {
		ws.timer.Stop()
		ws.timer = nil
	}
	ws.mu.Unlock()
	if r.onWidgetSync != nil {
		r.onWidgetSync(raw)
	}
	return nil
}

func (r *LocalRuntime) ConsumePendingShares(ctx context.Context) ([]PendingShare, error) {
	if r == nil {
		return []PendingShare{}, nil
	}
	if ctx != nil && ctx.Err() != nil {
		return []PendingShare{}, ctx.Err()
	}
	shares, err := consumePendingSharesFromDir(r.sharedGroupDir)
	for _, s := range shares {
		if r.events != nil {
			r.events.Emit(EventPendingShare, "main", s)
		}
	}
	return shares, err
}
