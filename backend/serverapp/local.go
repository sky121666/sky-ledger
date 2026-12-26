package serverapp

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"sky-ledger/internal/modules/ai"
	"sky-ledger/internal/modules/notifications"
	"sky-ledger/internal/platform/config"
	"sky-ledger/internal/platform/crypto"
	"sky-ledger/internal/platform/db"
)

type LocalOptions struct {
	DataDir        string
	SharedGroupDir string
	Origins        []string
	DeviceName     string
	Platform       string
	OnEvent        func(LocalEvent)
	OnWidgetSync   func(jsonBytes []byte)
}

type LocalRuntime struct {
	root           *db.DB
	books          *BookHub
	sync           *localSyncEngine
	handler        http.Handler
	events         *eventRing
	sharedGroupDir string
	onWidgetSync   func(jsonBytes []byte)
	widgetSync     widgetSyncState

	lifecycleMu sync.Mutex
	suspended   bool
	closeOnce   sync.Once
	closeErr    error
}

func isValidIPPort(addr string) bool {
	host, port, err := net.SplitHostPort(addr)
	if err != nil || port == "" {
		return false
	}
	return net.ParseIP(host) != nil
}

func normalizeLocalRemoteAddr(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !isValidIPPort(r.RemoteAddr) {
			rCopy := *r
			rCopy.RemoteAddr = "127.0.0.1:0"
			r = &rCopy
		}
		next.ServeHTTP(w, r)
	})
}

func mergeLocalOrigins(extra []string) []string {
	defaults := []string{
		"mygo://localhost",
		"http://mygo.localhost",
		"https://mygo.localhost",
		"http://127.0.0.1:*",
		"http://localhost:*",
	}
	seen := make(map[string]struct{}, len(defaults)+len(extra))
	out := make([]string, 0, len(defaults)+len(extra))
	for _, list := range [][]string{defaults, extra} {
		for _, item := range list {
			s := strings.TrimSpace(item)
			if s == "" {
				continue
			}
			if _, ok := seen[s]; ok {
				continue
			}
			seen[s] = struct{}{}
			out = append(out, s)
		}
	}
	return out
}

// Publish a fully written file without replacing a concurrent creator's key.
func localSecret(dir, name string) (string, error) {
	path := filepath.Join(dir, name)
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		key := make([]byte, 32)
		if _, err = rand.Read(key); err != nil {
			return "", err
		}
		f, err := os.CreateTemp(dir, "."+name+"-*")
		if err != nil {
			return "", err
		}
		defer os.Remove(f.Name())
		_, err = f.WriteString(hex.EncodeToString(key))
		if err == nil {
			err = f.Sync()
		}
		if err = errors.Join(err, f.Close()); err != nil {
			return "", err
		}
		if err = os.Link(f.Name(), path); err != nil && !errors.Is(err, os.ErrExist) {
			if !errors.Is(err, os.ErrPermission) {
				return "", err
			}
			if _, statErr := os.Stat(path); errors.Is(statErr, os.ErrNotExist) {
				if err = os.Rename(f.Name(), path); err != nil {
					return "", err
				}
			}
		}
		data, err = os.ReadFile(path)
		if err != nil {
			return "", err
		}
	} else if err != nil {
		return "", err
	}
	if decoded, err := hex.DecodeString(string(data)); err != nil || len(decoded) != 32 {
		return "", fmt.Errorf("invalid local key file %s", name)
	}
	return string(data), nil
}

func OpenLocal(opts LocalOptions) (*LocalRuntime, error) {
	if err := os.MkdirAll(opts.DataDir, 0700); err != nil {
		return nil, err
	}
	jwt, err := localSecret(opts.DataDir, "jwt.secret")
	if err != nil {
		return nil, err
	}
	enc, err := localSecret(opts.DataDir, "encryption.key")
	if err != nil {
		return nil, err
	}
	cfg := config.Config{
		Mode:                "release",
		DBDriver:            "sqlite",
		Path:                filepath.Join(opts.DataDir, "ledger.db"),
		Secret:              jwt,
		JWTSecretPersistent: true,
		EncryptionKey:       enc,
		TrustedProxies:      []string{"127.0.0.1/32", "::1/128"},
		DisableCompression:  true,
		Origins:             mergeLocalOrigins(opts.Origins),
	}
	vault, err := crypto.NewVault(cfg.EncryptionKey)
	if err != nil {
		return nil, err
	}
	d, err := db.Open(cfg.Path)
	if err != nil {
		return nil, err
	}
	d.SetVault(vault)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	if err = ai.EncryptPlaintextSecrets(ctx, d); err == nil {
		err = notifications.EncryptPlaintextSecrets(ctx, d)
	}
	if err != nil {
		_ = d.Close()
		return nil, err
	}

	events := newEventRing(defaultEventRingCapacity, opts.OnEvent)
	rt := &LocalRuntime{
		root:           d,
		events:         events,
		sharedGroupDir: strings.TrimSpace(opts.SharedGroupDir),
		onWidgetSync:   opts.OnWidgetSync,
	}
	syncEngine, err := newLocalSyncEngineWithOptions(
		opts.DataDir,
		d,
		nil,
		opts.DeviceName,
		opts.Platform,
		events,
		func(bookID string, _ int) {
			rt.markWidgetDirty(bookID)
		},
	)
	if err != nil {
		_ = d.Close()
		return nil, err
	}
	router, books, _ := setupRouterWithHooks(d, cfg, routerHooks{
		localSync:    syncEngine,
		events:       events,
		onLocalWrite: rt.markWidgetDirty,
		onLogout:     rt.clearWidgetSnapshot,
	})
	books.mu.Lock()
	books.onRecurring = func(bookID string, created int) {
		events.Emit(EventLedgerChanged, bookID, map[string]any{
			"source":  "recurring",
			"created": created,
		})
		rt.markWidgetDirty(bookID)
	}
	platformLower := strings.ToLower(strings.TrimSpace(opts.Platform))
	if platformLower == "ios" || platformLower == "android" {
		books.disableAutoResume = true
	}
	books.mu.Unlock()
	if platformLower == "ios" || platformLower == "android" {
		books.SetPoolPolicy(2, 2*time.Minute)
	}

	rt.books = books
	rt.sync = syncEngine
	rt.handler = normalizeLocalRemoteAddr(router)
	syncEngine.Start()
	return rt, nil
}

func (r *LocalRuntime) Handler() http.Handler {
	if r == nil {
		return nil
	}
	return r.handler
}

func (r *LocalRuntime) EmitEvent(eventType, bookID string, payload any) LocalEvent {
	if r == nil || r.events == nil {
		return LocalEvent{}
	}
	return r.events.Emit(eventType, bookID, payload)
}

func (r *LocalRuntime) Suspend(ctx context.Context) error {
	if r == nil {
		return nil
	}
	if ctx == nil {
		ctx = context.Background()
	}
	r.lifecycleMu.Lock()
	defer r.lifecycleMu.Unlock()
	if r.suspended {
		return nil
	}
	r.suspended = true

	var errsOut error
	errsOut = errors.Join(errsOut, r.flushDirtyWidgetSnapshot(ctx))
	errsOut = errors.Join(errsOut, r.sync.Pause(ctx))
	errsOut = errors.Join(errsOut, r.books.Pause(ctx))
	errsOut = errors.Join(errsOut, r.root.Quiesce(ctx))
	return errsOut
}

func (r *LocalRuntime) Resume(ctx context.Context) error {
	if r == nil {
		return nil
	}
	if ctx == nil {
		ctx = context.Background()
	}
	r.lifecycleMu.Lock()
	defer r.lifecycleMu.Unlock()
	if !r.suspended {
		return nil
	}
	r.suspended = false

	r.root.Unquiesce()
	r.books.Resume()
	_, err := r.ConsumePendingShares(ctx)
	r.sync.Resume()
	return err
}

func (r *LocalRuntime) Close(ctx context.Context) error {
	if r == nil {
		return nil
	}
	r.closeOnce.Do(func() {
		r.widgetSync.mu.Lock()
		r.widgetSync.closed = true
		if r.widgetSync.timer != nil {
			r.widgetSync.timer.Stop()
			r.widgetSync.timer = nil
		}
		r.widgetSync.mu.Unlock()

		r.sync.Close()
		r.books.Close()
		r.closeErr = errors.Join(r.closeErr, r.root.Close())
	})
	return r.closeErr
}
