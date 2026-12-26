package main

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"
	"testing/fstest"

	"github.com/egoist/mygo/protocol"
	"sky-ledger/serverapp"
)

type stubRuntimeLifecycle struct {
	mu           sync.Mutex
	suspendCalls int
	resumeCalls  int
	suspendErr   error
	resumeErr    error
}

func (s *stubRuntimeLifecycle) Suspend(context.Context) error {
	s.mu.Lock()
	s.suspendCalls++
	err := s.suspendErr
	s.mu.Unlock()
	return err
}

func (s *stubRuntimeLifecycle) Resume(context.Context) error {
	s.mu.Lock()
	s.resumeCalls++
	err := s.resumeErr
	s.mu.Unlock()
	return err
}

func TestSameOriginMuxRouting(t *testing.T) {
	rt, err := serverapp.OpenLocal(serverapp.LocalOptions{
		DataDir:    filepath.Join(t.TempDir(), "local-ledger"),
		DeviceName: "test-device",
		Platform:   runtime.GOOS,
	})
	if err != nil {
		t.Fatalf("OpenLocal: %v", err)
	}
	defer func() {
		if err := rt.Close(context.Background()); err != nil {
			t.Errorf("Close: %v", err)
		}
	}()

	staticFS := fstest.MapFS{
		"index.html":    &fstest.MapFile{Data: []byte("<!doctype html><html><body>sky-ledger-spa</body></html>")},
		"assets/app.js": &fstest.MapFile{Data: []byte("console.log('sky-ledger');")},
	}
	mux := newSameOriginMux(rt.Handler(), staticFS)

	// 1. /api/v1/health must route to rt.Handler() without any TCP listener.
	healthReq := httptest.NewRequest(http.MethodGet, localAPIOrigin+"/api/v1/health", nil)
	healthRec := httptest.NewRecorder()
	mux.ServeHTTP(healthRec, healthReq)
	if healthRec.Code != http.StatusOK {
		t.Fatalf("GET /api/v1/health status = %d, body = %s", healthRec.Code, healthRec.Body.String())
	}
	var payload map[string]any
	if err := json.Unmarshal(healthRec.Body.Bytes(), &payload); err != nil {
		t.Fatalf("health response not valid JSON: %v (body=%s)", err, healthRec.Body.String())
	}

	// 2. / must serve index.html from the static frontend FS.
	rootReq := httptest.NewRequest(http.MethodGet, localAPIOrigin+"/", nil)
	rootRec := httptest.NewRecorder()
	mux.ServeHTTP(rootRec, rootReq)
	if rootRec.Code != http.StatusOK || !strings.Contains(rootRec.Body.String(), "sky-ledger-spa") {
		t.Fatalf("GET / status = %d, body = %q", rootRec.Code, rootRec.Body.String())
	}

	// 3. Static asset must be served directly.
	assetReq := httptest.NewRequest(http.MethodGet, localAPIOrigin+"/assets/app.js", nil)
	assetRec := httptest.NewRecorder()
	mux.ServeHTTP(assetRec, assetReq)
	if assetRec.Code != http.StatusOK || !strings.Contains(assetRec.Body.String(), "sky-ledger") {
		t.Fatalf("GET /assets/app.js status = %d, body = %q", assetRec.Code, assetRec.Body.String())
	}

	// 4. Extensionless SPA route must fall back to index.html.
	spaReq := httptest.NewRequest(http.MethodGet, localAPIOrigin+"/settings", nil)
	spaRec := httptest.NewRecorder()
	mux.ServeHTTP(spaRec, spaReq)
	if spaRec.Code != http.StatusOK || !strings.Contains(spaRec.Body.String(), "sky-ledger-spa") {
		t.Fatalf("GET /settings status = %d, body = %q", spaRec.Code, spaRec.Body.String())
	}

	// 5. Registering on the mygo scheme must succeed before window creation.
	if err := protocol.Handle("mygo", mux); err != nil {
		t.Fatalf("protocol.Handle(mygo): %v", err)
	}
	defer protocol.Unhandle("mygo")
	if !protocol.IsHandled("mygo") {
		t.Fatal("protocol.IsHandled(mygo) = false, want true")
	}
}

func TestLifecycleSuspendResumeAndEventForwarding(t *testing.T) {
	var mu sync.Mutex
	var emitted []LedgerEvent
	ctrl := newLifecycleController(func(evt LedgerEvent) {
		mu.Lock()
		emitted = append(emitted, evt)
		mu.Unlock()
	})

	rt, err := serverapp.OpenLocal(serverapp.LocalOptions{
		DataDir:    filepath.Join(t.TempDir(), "local-ledger"),
		DeviceName: "test-device",
		Platform:   runtime.GOOS,
		OnEvent:    ctrl.ForwardLocalEvent,
	})
	if err != nil {
		t.Fatalf("OpenLocal: %v", err)
	}
	defer func() {
		if err := rt.Close(context.Background()); err != nil {
			t.Errorf("Close: %v", err)
		}
	}()
	ctrl.Attach(rt)

	// Emit a local runtime event and confirm it bridges into LedgerEvent with seq/type/book_id/payload.
	ev := rt.EmitEvent(serverapp.EventLedgerChanged, "main", map[string]any{"hint": "transactions"})
	if ev.Seq == 0 {
		t.Fatalf("expected non-zero event seq, got %+v", ev)
	}

	// Exercise real Suspend -> Resume lifecycle against LocalRuntime.
	ctx := context.Background()
	if err := ctrl.HandleSuspend(ctx); err != nil {
		t.Fatalf("HandleSuspend: %v", err)
	}
	if err := ctrl.HandleResume(ctx); err != nil {
		t.Fatalf("HandleResume: %v", err)
	}

	mu.Lock()
	got := append([]LedgerEvent(nil), emitted...)
	mu.Unlock()

	if len(got) < 3 {
		t.Fatalf("expected at least 3 emitted events, got %d: %+v", len(got), got)
	}
	var foundChanged, foundSuspend, foundResume bool
	for _, item := range got {
		switch item.Type {
		case serverapp.EventLedgerChanged:
			if item.Seq == ev.Seq && item.BookID == "main" && item.Source == "local-core" && item.At != "" {
				foundChanged = true
			}
		case ledgerEventSuspend:
			if item.Source == "power" && item.Timestamp != "" {
				foundSuspend = true
			}
		case ledgerEventResume:
			if item.Source == "power" && item.Timestamp != "" {
				foundResume = true
			}
		}
	}
	if !foundChanged || !foundSuspend || !foundResume {
		t.Fatalf("missing expected events (changed=%t suspend=%t resume=%t): %+v", foundChanged, foundSuspend, foundResume, got)
	}
}

func TestLifecycleControllerStubCallsAndErrorPropagation(t *testing.T) {
	var emitted []LedgerEvent
	ctrl := newLifecycleController(func(evt LedgerEvent) {
		emitted = append(emitted, evt)
	})
	stub := &stubRuntimeLifecycle{
		suspendErr: errors.New("suspend failed"),
		resumeErr:  errors.New("resume failed"),
	}
	ctrl.Attach(stub)

	if err := ctrl.HandleSuspend(context.Background()); err == nil {
		t.Fatal("expected suspend error")
	}
	if err := ctrl.HandleResume(context.Background()); err == nil {
		t.Fatal("expected resume error")
	}
	if stub.suspendCalls != 1 || stub.resumeCalls != 1 {
		t.Fatalf("calls = (suspend=%d, resume=%d), want (1, 1)", stub.suspendCalls, stub.resumeCalls)
	}
	if len(emitted) != 2 || emitted[0].Type != ledgerEventSuspend || emitted[1].Type != ledgerEventResume {
		t.Fatalf("unexpected emitted events: %+v", emitted)
	}

	ctrl.Detach()
	if err := ctrl.HandleSuspend(context.Background()); err != nil {
		t.Fatalf("detached HandleSuspend returned error: %v", err)
	}
	if stub.suspendCalls != 1 {
		t.Fatalf("detached controller still called runtime Suspend (%d)", stub.suspendCalls)
	}
}

func TestWidgetSyncTriggersMobileReload(t *testing.T) {
	stub := &stubMobileCaller{}
	bridge := newMobileBridge(stub)
	handleWidgetSync(nil, bridge, []byte(`{"today_expense_cents":1234}`))
	if len(stub.calls) != 1 || stub.calls[0].method != "reloadWidgets" {
		t.Fatalf("mobile calls = %+v, want single reloadWidgets", stub.calls)
	}
}

func TestNoInitInDesktopNonTestFiles(t *testing.T) {
	entries, err := os.ReadDir(".")
	if err != nil {
		t.Fatal(err)
	}
	for _, entry := range entries {
		name := entry.Name()
		if entry.IsDir() || !strings.HasSuffix(name, ".go") || strings.HasSuffix(name, "_test.go") {
			continue
		}
		raw, err := os.ReadFile(name)
		if err != nil {
			t.Fatal(err)
		}
		if strings.Contains(string(raw), "func init(") {
			t.Errorf("%s defines func init(), which is forbidden to avoid Android #4295 deadlock", name)
		}
	}
}

func TestCanonicalizeHeadersAndStaticContentType(t *testing.T) {
	h := http.Header{
		"authorization":   []string{"Bearer tok"},
		"x-sky-token":     []string{"tok"},
		"x-book-id":       []string{"main"},
		"x-expected-user": []string{"1"},
	}
	canonicalizeHeaders(h)
	if got := h.Get("Authorization"); got != "Bearer tok" {
		t.Fatalf("Authorization = %q, want Bearer tok", got)
	}
	if got := h.Get("X-Sky-Token"); got != "tok" {
		t.Fatalf("X-Sky-Token = %q, want tok", got)
	}
	if got := h.Get("X-Book-ID"); got != "main" {
		t.Fatalf("X-Book-ID = %q, want main", got)
	}
	if got := h.Get("X-Expected-User"); got != "1" {
		t.Fatalf("X-Expected-User = %q, want 1", got)
	}

	if got := staticContentType("/assets/index.js"); got != "text/javascript; charset=utf-8" {
		t.Fatalf("js mime = %q", got)
	}
	if got := staticContentType("/assets/app.css"); got != "text/css; charset=utf-8" {
		t.Fatalf("css mime = %q", got)
	}
	if got := staticContentType("/unknown.bin"); got != "" {
		t.Fatalf("unknown mime = %q, want empty", got)
	}
}
