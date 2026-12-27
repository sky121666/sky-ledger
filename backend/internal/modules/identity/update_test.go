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
	origV := buildinfo.Version
	buildinfo.Version = "2.2.0"
	t.Cleanup(func() { buildinfo.Version = origV })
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
		{"2.3.0-beta.2", "2.3.0-beta.1", 1},
		{"2.3.0-rc.1", "2.3.0-beta.9", 1},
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

func TestSystemUpdateBetaChannelSelectionAndIsolatedCache(t *testing.T) {
	origV := buildinfo.Version
	buildinfo.Version = "2.2.0"
	t.Cleanup(func() { buildinfo.Version = origV })
	var stableHits, betaHits atomic.Int32
	var betaList atomic.Value
	betaList.Store([]map[string]any{
		{
			"tag_name":     "v2.5.0-draft.1",
			"html_url":     "https://github.com/sky121666/sky-ledger/releases/tag/v2.5.0-draft.1",
			"body":         "draft should be skipped",
			"published_at": "2026-12-27T02:00:00Z",
			"draft":        true,
			"prerelease":   true,
		},
		{
			"tag_name":     "v2.4.0-beta.1",
			"html_url":     "https://github.com/sky121666/sky-ledger/releases/tag/v2.4.0-beta.1",
			"body":         "older beta",
			"published_at": "2026-12-26T08:00:00Z",
			"draft":        false,
			"prerelease":   true,
		},
		{
			"tag_name":     "v2.4.0-rc.2",
			"html_url":     "https://github.com/sky121666/sky-ledger/releases/tag/v2.4.0-rc.2",
			"body":         "highest prerelease",
			"published_at": "2026-12-27T01:30:00Z",
			"draft":        false,
			"prerelease":   true,
		},
		{
			"tag_name":     "v2.3.0",
			"html_url":     "https://github.com/sky121666/sky-ledger/releases/tag/v2.3.0",
			"body":         "stable",
			"published_at": "2026-12-20T00:00:00Z",
			"draft":        false,
			"prerelease":   false,
		},
	})

	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.RequestURI() {
		case "/repos/sky121666/sky-ledger/releases/latest":
			stableHits.Add(1)
			_ = json.NewEncoder(w).Encode(map[string]any{
				"tag_name":     "v2.3.0",
				"html_url":     "https://github.com/sky121666/sky-ledger/releases/tag/v2.3.0",
				"body":         "stable release",
				"published_at": "2026-12-20T00:00:00Z",
			})
		case "/repos/sky121666/sky-ledger/releases?per_page=10":
			betaHits.Add(1)
			_ = json.NewEncoder(w).Encode(betaList.Load())
		default:
			t.Errorf("unexpected upstream path: %s", r.URL.RequestURI())
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer upstream.Close()

	now := time.Date(2026, 12, 27, 10, 0, 0, 0, time.UTC)
	enabled := true
	_, h, token := openIdentityWithOptions(t, Options{
		UpdateCheckEnabled: &enabled,
		ReleaseAPIURL:      upstream.URL + "/repos/sky121666/sky-ledger/releases/latest",
		HTTPClient:         upstream.Client(),
		Now:                func() time.Time { return now },
	})

	// 1. Fetch stable channel.
	w := doSystemUpdateRequest(h, "/api/v1/system/update", token)
	if w.Code != http.StatusOK {
		t.Fatalf("stable HTTP %d: %s", w.Code, w.Body.String())
	}
	var stableRes UpdateStatus
	if err := json.Unmarshal(w.Body.Bytes(), &stableRes); err != nil {
		t.Fatal(err)
	}
	if stableRes.Channel != "stable" || stableRes.LatestVersion != "2.3.0" || stableRes.PublishedAt != "2026-12-20T00:00:00Z" || !stableRes.HasUpdate {
		t.Fatalf("unexpected stable response: %+v", stableRes)
	}
	if stableHits.Load() != 1 || betaHits.Load() != 0 {
		t.Fatalf("hits after stable: stable=%d beta=%d", stableHits.Load(), betaHits.Load())
	}

	// 2. Fetch beta channel -> misses stable cache, fetches /releases?per_page=10, skips draft, picks v2.4.0-rc.2.
	w = doSystemUpdateRequest(h, "/api/v1/system/update?channel=beta", token)
	if w.Code != http.StatusOK {
		t.Fatalf("beta HTTP %d: %s", w.Code, w.Body.String())
	}
	var betaRes UpdateStatus
	if err := json.Unmarshal(w.Body.Bytes(), &betaRes); err != nil {
		t.Fatal(err)
	}
	if betaRes.Channel != "beta" || betaRes.LatestVersion != "2.4.0-rc.2" || betaRes.PublishedAt != "2026-12-27T01:30:00Z" || !betaRes.HasUpdate {
		t.Fatalf("unexpected beta response: %+v", betaRes)
	}
	if stableHits.Load() != 1 || betaHits.Load() != 1 {
		t.Fatalf("hits after beta: stable=%d beta=%d", stableHits.Load(), betaHits.Load())
	}

	// 3. Second calls within 6h hit each channel's own cache slot.
	now = now.Add(time.Hour)
	w = doSystemUpdateRequest(h, "/api/v1/system/update?channel=stable", token)
	if err := json.Unmarshal(w.Body.Bytes(), &stableRes); err != nil {
		t.Fatal(err)
	}
	w = doSystemUpdateRequest(h, "/api/v1/system/update?channel=beta", token)
	if err := json.Unmarshal(w.Body.Bytes(), &betaRes); err != nil {
		t.Fatal(err)
	}
	if stableHits.Load() != 1 || betaHits.Load() != 1 || stableRes.LatestVersion != "2.3.0" || betaRes.LatestVersion != "2.4.0-rc.2" {
		t.Fatalf("expected isolated cache hits: stableHits=%d betaHits=%d stable=%q beta=%q",
			stableHits.Load(), betaHits.Load(), stableRes.LatestVersion, betaRes.LatestVersion)
	}

	// 4. Force-refreshing beta only refreshes beta, leaving stable cached.
	betaList.Store([]map[string]any{
		{
			"tag_name":     "v2.4.0-rc.3",
			"html_url":     "https://github.com/sky121666/sky-ledger/releases/tag/v2.4.0-rc.3",
			"body":         "new rc",
			"published_at": "2026-12-27T03:00:00Z",
			"draft":        false,
			"prerelease":   true,
		},
	})
	w = doSystemUpdateRequest(h, "/api/v1/system/update?channel=beta&force=1", token)
	if err := json.Unmarshal(w.Body.Bytes(), &betaRes); err != nil {
		t.Fatal(err)
	}
	if betaHits.Load() != 2 || betaRes.LatestVersion != "2.4.0-rc.3" {
		t.Fatalf("expected forced beta refresh: hits=%d res=%+v", betaHits.Load(), betaRes)
	}
	w = doSystemUpdateRequest(h, "/api/v1/system/update?channel=stable", token)
	if err := json.Unmarshal(w.Body.Bytes(), &stableRes); err != nil {
		t.Fatal(err)
	}
	if stableHits.Load() != 1 || stableRes.LatestVersion != "2.3.0" {
		t.Fatalf("stable cache should remain intact: hits=%d res=%+v", stableHits.Load(), stableRes)
	}
}

func TestSystemUpdateAssetsMatchingAndMirrorRewrite(t *testing.T) {
	t.Setenv("LEDGER_UPDATE_MIRROR_URL", "https://gh-mirror.example.com/")

	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"tag_name":     "v2.3.0",
			"html_url":     "https://github.com/sky121666/sky-ledger/releases/tag/v2.3.0",
			"body":         "Assets release",
			"published_at": "2026-12-27T01:00:00Z",
			"assets": []map[string]any{
				{
					"name":                 "sky-ledger-2.3.0-universal.apk",
					"browser_download_url": "https://github.com/sky121666/sky-ledger/releases/download/v2.3.0/sky-ledger-2.3.0-universal.apk",
					"size":                 19000000,
					"digest":               "md5:ignored",
				},
				{
					"name":                 "sky-ledger-2.3.0-arm64.apk",
					"browser_download_url": "https://github.com/sky121666/sky-ledger/releases/download/v2.3.0/sky-ledger-2.3.0-arm64.apk",
					"size":                 18432000,
					"digest":               "sha256:abc123def456",
				},
				{
					"name":                 "sky-ledger-2.3.0.ipa",
					"browser_download_url": "https://github.com/sky121666/sky-ledger/releases/download/v2.3.0/sky-ledger-2.3.0.ipa",
					"size":                 21504000,
					"digest":               "sha256:ipa999",
				},
				{
					"name":                 "sky-ledger-2.3.0-arm64.dmg",
					"browser_download_url": "https://github.com/sky121666/sky-ledger/releases/download/v2.3.0/sky-ledger-2.3.0-arm64.dmg",
					"size":                 31457280,
				},
				{
					"name":                 "sky-ledger-2.3.0-portable.exe",
					"browser_download_url": "https://github.com/sky121666/sky-ledger/releases/download/v2.3.0/sky-ledger-2.3.0-portable.exe",
					"size":                 25000000,
				},
				{
					"name":                 "sky-ledger-2.3.0-setup.exe",
					"browser_download_url": "https://github.com/sky121666/sky-ledger/releases/download/v2.3.0/sky-ledger-2.3.0-setup.exe",
					"size":                 27262976,
					"digest":               "sha256:win777",
				},
			},
		})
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
		t.Fatalf("HTTP %d: %s", w.Code, w.Body.String())
	}
	var res UpdateStatus
	if err := json.Unmarshal(w.Body.Bytes(), &res); err != nil {
		t.Fatal(err)
	}
	if res.Assets == nil {
		t.Fatalf("expected matched assets, got nil")
	}
	if res.Assets.AndroidAPK == nil ||
		res.Assets.AndroidAPK.Name != "sky-ledger-2.3.0-arm64.apk" ||
		res.Assets.AndroidAPK.Size != 18432000 ||
		res.Assets.AndroidAPK.SHA256 != "abc123def456" ||
		res.Assets.AndroidAPK.URL != "https://gh-mirror.example.com/https://github.com/sky121666/sky-ledger/releases/download/v2.3.0/sky-ledger-2.3.0-arm64.apk" {
		t.Fatalf("unexpected android_apk: %+v", res.Assets.AndroidAPK)
	}
	if res.Assets.IOSIPA == nil ||
		res.Assets.IOSIPA.Name != "sky-ledger-2.3.0.ipa" ||
		res.Assets.IOSIPA.SHA256 != "ipa999" ||
		res.Assets.IOSIPA.URL != "https://gh-mirror.example.com/https://github.com/sky121666/sky-ledger/releases/download/v2.3.0/sky-ledger-2.3.0.ipa" {
		t.Fatalf("unexpected ios_ipa: %+v", res.Assets.IOSIPA)
	}
	if res.Assets.MacOSDMG == nil ||
		res.Assets.MacOSDMG.Name != "sky-ledger-2.3.0-arm64.dmg" ||
		res.Assets.MacOSDMG.SHA256 != "" ||
		res.Assets.MacOSDMG.URL != "https://gh-mirror.example.com/https://github.com/sky121666/sky-ledger/releases/download/v2.3.0/sky-ledger-2.3.0-arm64.dmg" {
		t.Fatalf("unexpected macos_dmg: %+v", res.Assets.MacOSDMG)
	}
	if res.Assets.WindowsEXE == nil ||
		res.Assets.WindowsEXE.Name != "sky-ledger-2.3.0-setup.exe" ||
		res.Assets.WindowsEXE.SHA256 != "win777" ||
		res.Assets.WindowsEXE.URL != "https://gh-mirror.example.com/https://github.com/sky121666/sky-ledger/releases/download/v2.3.0/sky-ledger-2.3.0-setup.exe" {
		t.Fatalf("unexpected windows_exe: %+v", res.Assets.WindowsEXE)
	}

	// Non-GitHub URLs must not be prefixed by mirror.
	nonGH := applyMirrorURL("https://cdn.example.org/app.apk", normalizeMirrorURL("https://gh-mirror.example.com/"))
	if nonGH != "https://cdn.example.org/app.apk" {
		t.Fatalf("non-GitHub URL should not be rewritten, got %q", nonGH)
	}
}
