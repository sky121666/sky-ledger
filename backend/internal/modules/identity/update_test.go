package identity

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"sync/atomic"
	"testing"
	"time"

	"sky-ledger/internal/platform/auth"
	"sky-ledger/internal/platform/buildinfo"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/httpx"

	"github.com/gin-gonic/gin"
)

func openIdentityWithOptions(t *testing.T, opts Options) (*db.DB, http.Handler, string) {
	t.Helper()
	d, err := db.Open(filepath.Join(t.TempDir(), "identity.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { d.Close() })
	gin.SetMode(gin.TestMode)
	r := gin.New()
	Register(httpx.API{RouterGroup: r.Group("/api/v1"), DB: d}, testDeviceKey, auth.NewLimiter(10, time.Minute), opts)

	w := deviceRequest(r, "POST", "init", deviceLogin, "", nil)
	token := deviceToken(t, w, http.StatusCreated)
	return d, r, token
}

func doSystemUpdateRequest(h http.Handler, path, token string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodGet, path, nil)
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, req)
	return w
}

func TestSystemUpdateRequiresAuth(t *testing.T) {
	enabled := false
	_, h, _ := openIdentityWithOptions(t, Options{UpdateCheckEnabled: &enabled})
	w := doSystemUpdateRequest(h, "/api/v1/system/update", "")
	if w.Code != http.StatusUnauthorized {
		t.Fatalf("HTTP %d, want 401", w.Code)
	}
}

func TestSystemUpdateMockCacheAndForce(t *testing.T) {
	var hits atomic.Int32
	var tag atomic.Value
	tag.Store("v2.3.0")

	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]string{
			"tag_name": tag.Load().(string),
			"html_url": "https://github.com/sky121666/sky-ledger/releases/tag/" + tag.Load().(string),
			"body":     "Release notes for " + tag.Load().(string),
		})
	}))
	defer upstream.Close()

	now := time.Date(2026, 12, 27, 10, 0, 0, 0, time.UTC)
	enabled := true
	_, h, token := openIdentityWithOptions(t, Options{
		UpdateCheckEnabled: &enabled,
		ReleaseAPIURL:      upstream.URL,
		HTTPClient:         upstream.Client(),
		Now:                func() time.Time { return now },
	})

	// First request fetches from upstream.
	w := doSystemUpdateRequest(h, "/api/v1/system/update", token)
	if w.Code != http.StatusOK {
		t.Fatalf("HTTP %d, want 200: %s", w.Code, w.Body.String())
	}
	var res UpdateStatus
	if err := json.Unmarshal(w.Body.Bytes(), &res); err != nil {
		t.Fatal(err)
	}
	if !res.Enabled || !res.HasUpdate || res.CurrentVersion != buildinfo.Current().Version || res.LatestVersion != "2.3.0" || res.Error != "" {
		t.Fatalf("unexpected first response: %+v", res)
	}
	if hits.Load() != 1 {
		t.Fatalf("hits = %d, want 1", hits.Load())
	}

	// Second request within 6h hits cache even when upstream changes.
	tag.Store("v2.4.0")
	now = now.Add(2 * time.Hour)
	w = doSystemUpdateRequest(h, "/api/v1/system/update", token)
	if err := json.Unmarshal(w.Body.Bytes(), &res); err != nil {
		t.Fatal(err)
	}
	if hits.Load() != 1 || res.LatestVersion != "2.3.0" {
		t.Fatalf("expected cache hit: hits=%d latest=%q", hits.Load(), res.LatestVersion)
	}

	// ?force=1 bypasses cache.
	w = doSystemUpdateRequest(h, "/api/v1/system/update?force=1", token)
	if err := json.Unmarshal(w.Body.Bytes(), &res); err != nil {
		t.Fatal(err)
	}
	if hits.Load() != 2 || res.LatestVersion != "2.4.0" || !res.HasUpdate {
		t.Fatalf("expected forced refresh: hits=%d res=%+v", hits.Load(), res)
	}

	// After 6h TTL expires, normal request fetches again.
	tag.Store("v2.2.0")
	now = now.Add(6*time.Hour + time.Minute)
	w = doSystemUpdateRequest(h, "/api/v1/system/update", token)
	if err := json.Unmarshal(w.Body.Bytes(), &res); err != nil {
		t.Fatal(err)
	}
	if hits.Load() != 3 || res.LatestVersion != "2.2.0" || res.HasUpdate {
		t.Fatalf("expected post-TTL refresh with no update: hits=%d res=%+v", hits.Load(), res)
	}
}

func TestSystemUpdateDisabledMode(t *testing.T) {
	var hits atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		w.WriteHeader(http.StatusOK)
	}))
	defer upstream.Close()

	enabled := false
	_, h, token := openIdentityWithOptions(t, Options{
		UpdateCheckEnabled: &enabled,
		ReleaseAPIURL:      upstream.URL,
		HTTPClient:         upstream.Client(),
	})

	w := doSystemUpdateRequest(h, "/api/v1/system/update?force=1", token)
	if w.Code != http.StatusOK {
		t.Fatalf("HTTP %d, want 200", w.Code)
	}
	var res UpdateStatus
	if err := json.Unmarshal(w.Body.Bytes(), &res); err != nil {
		t.Fatal(err)
	}
	if res.Enabled || res.HasUpdate || res.CurrentVersion != buildinfo.Current().Version {
		t.Fatalf("unexpected disabled response: %+v", res)
	}
	if hits.Load() != 0 {
		t.Fatalf("upstream should not be called when disabled, hits=%d", hits.Load())
	}
}

func TestSystemUpdateNetworkAndStatusFailureGraceful(t *testing.T) {
	// Upstream returns 502 first, then 200; failure must not 500 and must not be cached.
	var calls atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if calls.Add(1) == 1 {
			w.WriteHeader(http.StatusBadGateway)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"tag_name":"v2.5.0","html_url":"https://github.com/sky121666/sky-ledger/releases/tag/v2.5.0","body":"ok"}`))
	}))
	defer upstream.Close()

	enabled := true
	_, h, token := openIdentityWithOptions(t, Options{
		UpdateCheckEnabled: &enabled,
		ReleaseAPIURL:      upstream.URL,
		HTTPClient:         upstream.Client(),
	})

	w := doSystemUpdateRequest(h, "/api/v1/system/update", token)
	if w.Code != http.StatusOK {
		t.Fatalf("HTTP %d, want 200 on upstream 502", w.Code)
	}
	var res UpdateStatus
	if err := json.Unmarshal(w.Body.Bytes(), &res); err != nil {
		t.Fatal(err)
	}
	if res.HasUpdate || !res.Enabled || res.Error == "" {
		t.Fatalf("expected graceful error response, got %+v", res)
	}

	// Next call retries because error was not cached.
	w = doSystemUpdateRequest(h, "/api/v1/system/update", token)
	if w.Code != http.StatusOK {
		t.Fatalf("HTTP %d, want 200", w.Code)
	}
	res = UpdateStatus{}
	if err := json.Unmarshal(w.Body.Bytes(), &res); err != nil {
		t.Fatal(err)
	}
	if !res.HasUpdate || res.LatestVersion != "2.5.0" || res.Error != "" {
		t.Fatalf("expected recovery after transient failure, got %+v", res)
	}

	// Closed server simulates network error.
	upstream.Close()
	w = doSystemUpdateRequest(h, "/api/v1/system/update?force=1", token)
	if w.Code != http.StatusOK {
		t.Fatalf("HTTP %d, want 200 on network error", w.Code)
	}
	res = UpdateStatus{}
	if err := json.Unmarshal(w.Body.Bytes(), &res); err != nil {
		t.Fatal(err)
	}
	if res.HasUpdate || res.Error == "" {
		t.Fatalf("expected graceful network error, got %+v", res)
	}
}

func TestCompareSemver(t *testing.T) {
	cases := []struct {
		a, b string
		want int
	}{
		{"2.3.0", "2.2.0", 1},
		{"2.2.0", "2.2.0", 0},
		{"2.1.9", "2.2.0", -1},
		{"2.2.0", "2.2.0-rc.1", 1},
		{"v2.2.1", "2.2.0", 1},
	}
	for _, tc := range cases {
		got, err := compareSemver(tc.a, tc.b)
		if err != nil {
			t.Fatalf("compareSemver(%q, %q) error: %v", tc.a, tc.b, err)
		}
		if got != tc.want {
			t.Fatalf("compareSemver(%q, %q) = %d, want %d", tc.a, tc.b, got, tc.want)
		}
	}
}
