package main

import (
	"context"
	"errors"
	"io/fs"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/protocol"
	"sky-ledger/serverapp"
)

// LedgerEvent is the unified host-to-frontend broadcast payload for "ledger:event".
type LedgerEvent struct {
	Seq       uint64 `json:"seq,omitempty"`
	Type      string `json:"type"`
	BookID    string `json:"book_id,omitempty"`
	Payload   any    `json:"payload,omitempty"`
	Source    string `json:"source,omitempty"`
	At        string `json:"at,omitempty"`
	Timestamp string `json:"timestamp,omitempty"`
}

const (
	ledgerEventSuspend = "suspend"
	ledgerEventResume  = "resume"
	localAPIOrigin     = "mygo://localhost"
	lifecycleTimeout   = 10 * time.Second
)

func localAPIOriginForOS(goos string) string {
	if goos == "android" {
		return "https://ledger.localhost"
	}
	return "ledger://localhost"
}

var ledgerEvent = mygo.NewEvent[LedgerEvent]("ledger:event")

type runtimeLifecycle interface {
	Suspend(ctx context.Context) error
	Resume(ctx context.Context) error
}

type lifecycleController struct {
	mu   sync.RWMutex
	rt   runtimeLifecycle
	emit func(LedgerEvent)
}

func newLifecycleController(emit func(LedgerEvent)) *lifecycleController {
	if emit == nil {
		emit = broadcastLedgerEvent
	}
	return &lifecycleController{emit: emit}
}

func (c *lifecycleController) Attach(rt runtimeLifecycle) {
	c.mu.Lock()
	c.rt = rt
	c.mu.Unlock()
}

func (c *lifecycleController) Detach() {
	c.mu.Lock()
	c.rt = nil
	c.mu.Unlock()
}

func (c *lifecycleController) runtime() runtimeLifecycle {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return c.rt
}

func (c *lifecycleController) ForwardLocalEvent(ev serverapp.LocalEvent) {
	c.emit(ledgerEventFromLocal(ev))
}

func (c *lifecycleController) HandleSuspend(ctx context.Context) error {
	var err error
	if rt := c.runtime(); rt != nil {
		if err = rt.Suspend(ctx); err != nil {
			log.Printf("local suspend: %v", err)
		}
	}
	c.emit(newLedgerEvent(ledgerEventSuspend, "power"))
	return err
}

func (c *lifecycleController) HandleResume(ctx context.Context) error {
	var err error
	if rt := c.runtime(); rt != nil {
		if err = rt.Resume(ctx); err != nil {
			log.Printf("local resume: %v", err)
		}
	}
	c.emit(newLedgerEvent(ledgerEventResume, "power"))
	return err
}

func newLedgerEvent(eventType, source string) LedgerEvent {
	now := time.Now().UTC().Format(time.RFC3339)
	return LedgerEvent{
		Type:      eventType,
		Source:    source,
		At:        now,
		Timestamp: now,
	}
}

func ledgerEventFromLocal(ev serverapp.LocalEvent) LedgerEvent {
	ts := ev.At
	if ts == "" {
		ts = time.Now().UTC().Format(time.RFC3339)
	}
	return LedgerEvent{
		Seq:       ev.Seq,
		Type:      ev.Type,
		BookID:    ev.BookID,
		Payload:   ev.Payload,
		Source:    "local-core",
		At:        ts,
		Timestamp: ts,
	}
}

func broadcastLedgerEvent(evt LedgerEvent) {
	if err := ledgerEvent.Broadcast(evt); err != nil {
		log.Printf("ledger:event (%s): %v", evt.Type, err)
	}
}

// registerLifecycleHooks wires MyGo Power suspend/resume hooks to the local
// runtime lifecycle and unified "ledger:event" broadcast channel. Call only
// after App startup (never in init()).
func registerLifecycleHooks(ctrl *lifecycleController) func() {
	if ctrl == nil {
		ctrl = newLifecycleController(nil)
	}
	offSuspend := mygo.Power.OnSuspend(func() {
		ctx, cancel := context.WithTimeout(context.Background(), lifecycleTimeout)
		defer cancel()
		_ = ctrl.HandleSuspend(ctx)
	})
	offResume := mygo.Power.OnResume(func() {
		ctx, cancel := context.WithTimeout(context.Background(), lifecycleTimeout)
		defer cancel()
		_ = ctrl.HandleResume(ctx)
	})
	return func() {
		offSuspend()
		offResume()
	}
}

// newSameOriginMux mounts /api/ on the embedded local runtime handler and serves
// all remaining paths from the static frontend filesystem over mygo://localhost.
func staticContentType(path string) string {
	switch strings.ToLower(filepath.Ext(path)) {
	case ".js", ".mjs":
		return "text/javascript; charset=utf-8"
	case ".css":
		return "text/css; charset=utf-8"
	case ".html":
		return "text/html; charset=utf-8"
	case ".svg":
		return "image/svg+xml"
	case ".json", ".webmanifest":
		return "application/json; charset=utf-8"
	case ".png":
		return "image/png"
	case ".woff2":
		return "font/woff2"
	default:
		return ""
	}
}

func canonicalizeHeaders(h http.Header) {
	for k, vals := range h {
		ck := http.CanonicalHeaderKey(k)
		if ck != k {
			delete(h, k)
			h[ck] = append(h[ck], vals...)
		}
	}
}

func newSameOriginMux(apiHandler http.Handler, frontendFS fs.FS) http.Handler {
	mux := http.NewServeMux()
	if apiHandler != nil {
		mux.HandleFunc("/api/", func(w http.ResponseWriter, r *http.Request) {
			canonicalizeHeaders(r.Header)
			apiHandler.ServeHTTP(w, r)
		})
	} else {
		mux.Handle("/api/", http.NotFoundHandler())
	}
	if frontendFS != nil {
		fsHandler := protocol.FileServer(frontendFS)
		mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Access-Control-Allow-Origin", "*")
			if ct := staticContentType(r.URL.Path); ct != "" {
				w.Header().Set("Content-Type", ct)
			}
			fsHandler.ServeHTTP(w, r)
		})
	} else {
		mux.Handle("/", http.NotFoundHandler())
	}
	return mux
}

func resolveFrontendFS() fs.FS {
	if dir := strings.TrimSpace(os.Getenv("MYGO_FRONTEND_DIST")); dir != "" {
		if info, err := os.Stat(dir); err == nil && info.IsDir() {
			return os.DirFS(dir)
		}
	}
	for _, candidate := range []string{"../client/dist", "client/dist"} {
		if info, err := os.Stat(filepath.Join(candidate, "index.html")); err == nil && !info.IsDir() {
			return os.DirFS(candidate)
		}
	}
	return nil
}

func resolveSharedGroupDir(mobile *MobileBridge) string {
	if mobile == nil || !mobile.Available() || runtime.GOOS != "ios" {
		return ""
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	dir, err := mobile.AppGroupContainerPath(ctx, "")
	if err != nil {
		if !errors.Is(err, ErrMobileUnsupported) {
			log.Printf("app group container: %v", err)
		}
		return ""
	}
	return strings.TrimSpace(dir)
}

func resolveDeviceName() string {
	if host, err := os.Hostname(); err == nil {
		if trimmed := strings.TrimSpace(host); trimmed != "" {
			return trimmed
		}
	}
	return "sky-ledger-" + runtime.GOOS
}

func handleWidgetSync(svc *desktopService, mobile *MobileBridge, raw []byte) {
	if svc != nil {
		if err := svc.SyncWidgetBundle(string(raw)); err != nil {
			log.Printf("widget tray sync: %v", err)
		}
	}
	if mobile == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := mobile.ReloadWidgets(ctx); err != nil && !errors.Is(err, ErrMobileUnsupported) {
		log.Printf("widget reload: %v", err)
	}
}
