package serverapp

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestLocalRuntimeZeroPortAndCORS(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "local-rt")
	sharedDir := filepath.Join(t.TempDir(), "shared-group")

	var mu sync.Mutex
	var gotEvents []LocalEvent
	var widgetPayloads [][]byte

	rt, err := OpenLocal(LocalOptions{
		DataDir:        dir,
		SharedGroupDir: sharedDir,
		Origins:        []string{"capacitor://localhost"},
		DeviceName:     "sky账本 iPhone",
		Platform:       "ios",
		OnEvent: func(ev LocalEvent) {
			mu.Lock()
			gotEvents = append(gotEvents, ev)
			mu.Unlock()
		},
		OnWidgetSync: func(raw []byte) {
			mu.Lock()
			cp := append([]byte(nil), raw...)
			widgetPayloads = append(widgetPayloads, cp)
			mu.Unlock()
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	defer func() {
		if err := rt.Close(context.Background()); err != nil {
			t.Error(err)
		}
	}()

	// 1. Non-IP RemoteAddr + Accept-Encoding: gzip must work without gzip compression.
	req := httptest.NewRequest(http.MethodGet, "http://localhost/api/v1/health", nil)
	req.RemoteAddr = "mygo:1"
	req.Header.Set("Accept-Encoding", "gzip")
	w := httptest.NewRecorder()
	rt.Handler().ServeHTTP(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("health status=%d body=%s", w.Code, w.Body.String())
	}
	if ce := w.Header().Get("Content-Encoding"); ce != "" {
		t.Fatalf("expected no Content-Encoding in zero-port local mode, got %q", ce)
	}

	// 2. Custom scheme same-origin CORS & injected LocalOptions.Origins.
	for _, tc := range []struct {
		scheme string
		host   string
		origin string
		want   int
	}{
		{"skyledger", "localhost", "skyledger://localhost", http.StatusNoContent},
		{"http", "localhost", "capacitor://localhost", http.StatusNoContent},
		{"http", "localhost", "https://evil.example", http.StatusForbidden},
	} {
		r := httptest.NewRequest(http.MethodOptions, "/api/v1/transactions", nil)
		r.URL = &url.URL{Scheme: tc.scheme, Host: tc.host, Path: "/api/v1/transactions"}
		r.Host = tc.host
		r.RemoteAddr = "mygo:2"
		r.Header.Set("Origin", tc.origin)
		rec := httptest.NewRecorder()
		rt.Handler().ServeHTTP(rec, r)
		if rec.Code != tc.want {
			t.Fatalf("CORS %+v: got %d want %d body=%s", tc, rec.Code, tc.want, rec.Body.String())
		}
	}

	// 3. Auth init over zero-port handler (Bearer token).
	initReq := httptest.NewRequest(http.MethodPost, "/api/v1/auth/init", strings.NewReader(`{"username":"Sky","password":"abcdef"}`))
	initReq.RemoteAddr = "mygo:3"
	initReq.Header.Set("Content-Type", "application/json")
	initRec := httptest.NewRecorder()
	rt.Handler().ServeHTTP(initRec, initReq)
	if initRec.Code != http.StatusCreated {
		t.Fatalf("auth init status=%d body=%s", initRec.Code, initRec.Body.String())
	}
	var initResp struct {
		Token string `json:"token"`
	}
	if err := json.Unmarshal(initRec.Body.Bytes(), &initResp); err != nil || initResp.Token == "" {
		t.Fatalf("missing token: %v %s", err, initRec.Body.String())
	}

	// 4. Widget snapshot flush + atomic file + OnWidgetSync callback.
	if err := rt.FlushWidgetSnapshot(context.Background(), "main"); err != nil {
		t.Fatalf("FlushWidgetSnapshot: %v", err)
	}
	snapBytes, err := os.ReadFile(filepath.Join(sharedDir, widgetBundleFileName))
	if err != nil {
		t.Fatalf("read widget_bundle_v2.json: %v", err)
	}
	var snap map[string]any
	if err := json.Unmarshal(snapBytes, &snap); err != nil || snap["month"] == "" {
		t.Fatalf("invalid widget snapshot: %v %s", err, string(snapBytes))
	}
	mu.Lock()
	syncCount := len(widgetPayloads)
	mu.Unlock()
	if syncCount == 0 {
		t.Fatal("expected OnWidgetSync callback to fire")
	}

	// 5. Pending share atomic consume + sanitization + event bus emission.
	if err := os.WriteFile(filepath.Join(sharedDir, pendingShareFileName), []byte(`{"text":"午饭\r\n\u0007 35元  ","created_at":"2026-04-15T12:00:00Z"}`), 0600); err != nil {
		t.Fatal(err)
	}
	queueDir := filepath.Join(sharedDir, pendingSharesDirName)
	if err := os.MkdirAll(queueDir, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(queueDir, "001.json"), []byte(`{"text":"咖啡 18元","created_at":"2026-04-15T12:01:00Z"}`), 0600); err != nil {
		t.Fatal(err)
	}
	shares, err := rt.ConsumePendingShares(context.Background())
	if err != nil {
		t.Fatalf("ConsumePendingShares: %v", err)
	}
	if len(shares) != 2 || shares[0].Text != "午饭\n 35元" || shares[1].Text != "咖啡 18元" {
		t.Fatalf("unexpected shares: %+v", shares)
	}
	// Second consume must return empty (files deleted).
	shares2, err := rt.ConsumePendingShares(context.Background())
	if err != nil || len(shares2) != 0 {
		t.Fatalf("expected empty second consume, got %+v err=%v", shares2, err)
	}

	// 6. Reverse event bus ring buffer + GET /api/v1/local/events?since_seq=N.
	for i := range 35 {
		rt.EmitEvent(EventQuickAdd, "main", map[string]int{"i": i})
	}
	evReq := httptest.NewRequest(http.MethodGet, "/api/v1/local/events?since_seq=0", nil)
	evReq.RemoteAddr = "mygo:4"
	evReq.Header.Set("Authorization", "Bearer "+initResp.Token)
	evRec := httptest.NewRecorder()
	rt.Handler().ServeHTTP(evRec, evReq)
	if evRec.Code != http.StatusOK {
		t.Fatalf("events status=%d body=%s", evRec.Code, evRec.Body.String())
	}
	var evResp LocalEventsResponse
	if err := json.Unmarshal(evRec.Body.Bytes(), &evResp); err != nil {
		t.Fatal(err)
	}
	if len(evResp.Events) != defaultEventRingCapacity {
		t.Fatalf("expected %d events in ring buffer, got %d", defaultEventRingCapacity, len(evResp.Events))
	}
	if evResp.LatestSeq != evResp.Events[len(evResp.Events)-1].Seq {
		t.Fatalf("latest_seq mismatch: %+v", evResp)
	}

	// Delta query with since_seq.
	deltaReq := httptest.NewRequest(http.MethodGet, "/api/v1/local/events?since_seq=35", nil)
	deltaReq.RemoteAddr = "mygo:4"
	deltaReq.Header.Set("Authorization", "Bearer "+initResp.Token)
	deltaRec := httptest.NewRecorder()
	rt.Handler().ServeHTTP(deltaRec, deltaReq)
	if deltaRec.Code != http.StatusOK {
		t.Fatalf("delta events status=%d", deltaRec.Code)
	}
	var deltaResp LocalEventsResponse
	if err := json.Unmarshal(deltaRec.Body.Bytes(), &deltaResp); err != nil {
		t.Fatal(err)
	}
	if len(deltaResp.Events) != int(evResp.LatestSeq-35) {
		t.Fatalf("expected %d delta events, got %d", evResp.LatestSeq-35, len(deltaResp.Events))
	}

	// 7. Suspend and Resume lifecycle.
	rt.markWidgetDirty("main")
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := rt.Suspend(ctx); err != nil {
		t.Fatalf("Suspend: %v", err)
	}
	// Write a pending share while suspended; Resume should consume it.
	if err := os.WriteFile(filepath.Join(sharedDir, pendingShareFileName), []byte(`{"text":"打车 24元","created_at":"2026-04-15T13:00:00Z"}`), 0600); err != nil {
		t.Fatal(err)
	}
	if err := rt.Resume(ctx); err != nil {
		t.Fatalf("Resume: %v", err)
	}
	// Verify DB is responsive after Resume.
	statusReq := httptest.NewRequest(http.MethodGet, "/api/v1/auth/status", nil)
	statusReq.RemoteAddr = "mygo:5"
	statusReq.Header.Set("Authorization", "Bearer "+initResp.Token)
	statusRec := httptest.NewRecorder()
	rt.Handler().ServeHTTP(statusRec, statusReq)
	if statusRec.Code != http.StatusOK {
		t.Fatalf("auth status after Resume=%d body=%s", statusRec.Code, statusRec.Body.String())
	}

	// Check device ID platform prefix.
	rt.sync.stateMu.RLock()
	deviceID := rt.sync.state.DeviceID
	rt.sync.stateMu.RUnlock()
	if !strings.HasPrefix(deviceID, "ios-") {
		t.Fatalf("expected ios- prefix on device_id, got %q", deviceID)
	}

	mu.Lock()
	foundResumeShare := false
	for _, ev := range gotEvents {
		if ev.Type == EventPendingShare {
			if p, ok := ev.Payload.(PendingShare); ok && p.Text == "打车 24元" {
				foundResumeShare = true
			}
		}
	}
	mu.Unlock()
	if !foundResumeShare {
		t.Fatal("expected Resume to consume pending share and emit ledger:pending-share")
	}
}

func TestLocalSyncInjectedDeviceIdentityAndEvents(t *testing.T) {
	var gotPair struct {
		Code       string `json:"code"`
		DeviceName string `json:"device_name"`
		Platform   string `json:"platform"`
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v1/auth/pair":
			_ = json.NewDecoder(r.Body).Decode(&gotPair)
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"token":"pair-tok-123"}`))
		case "/api/v1/sync/status":
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"book_epoch":"ep-1","latest_seq":0}`))
		case "/api/v1/sync/pull":
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"book_epoch":"ep-1","next_seq":0,"has_more":false,"changes":[]}`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	var mu sync.Mutex
	var eventTypes []string
	rt, err := OpenLocal(LocalOptions{
		DataDir:    filepath.Join(t.TempDir(), "pair-rt"),
		DeviceName: "Pixel 9",
		Platform:   "android",
		OnEvent: func(ev LocalEvent) {
			mu.Lock()
			eventTypes = append(eventTypes, ev.Type)
			mu.Unlock()
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	defer rt.Close(context.Background())

	pairLink := "skyledger://pair?server=" + url.QueryEscape(srv.URL) + "&code=ABC123"
	if _, err := rt.sync.Configure(context.Background(), LocalSyncConfigRequest{
		PairingLink: pairLink,
		Enabled:     true,
	}); err != nil {
		t.Fatalf("Configure: %v", err)
	}
	if gotPair.DeviceName != "Pixel 9" || gotPair.Platform != "android" {
		t.Fatalf("unexpected pairing payload: %+v", gotPair)
	}
	if _, err := rt.sync.Run(context.Background()); err != nil {
		t.Fatalf("Run: %v", err)
	}
	mu.Lock()
	types := append([]string(nil), eventTypes...)
	mu.Unlock()
	if len(types) < 3 || types[0] != EventLocalSyncStatus {
		t.Fatalf("expected local-sync:status events, got %v", types)
	}
}
