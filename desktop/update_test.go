package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestCompareVersions(t *testing.T) {
	cases := []struct {
		current string
		latest  string
		want    int
	}{
		{"2.0.0", "2.0.0", 0},
		{"2.0.0", "v2.0.0", 0},
		{"v2.0.0", "V2.0.0+build.123", 0},
		{"2.0.0", "2.0.1", -1},
		{"2.0.0", "v2.1.0", -1},
		{"2.0.0", "3.0.0-alpha.1", -1},
		{"2.0.0", "1.9.9", 1},
		{"2.0.0", "v2.0.0-rc.1", 1},
		{"2.0.0-alpha", "2.0.0", -1},
		{"2.0.0-alpha", "2.0.0-alpha.1", -1},
		{"2.0.0-alpha.1", "2.0.0-alpha.beta", -1},
		{"2.0.0-alpha.2", "2.0.0-alpha.10", -1},
		{"2.0.0-beta.2", "2.0.0-beta.11", -1},
		{"2.0.0-beta.11", "2.0.0-rc.1", -1},
		{"2.0.0-rc.1", "2.0.0-rc.1", 0},
		{"2.0.0-rc.2", "2.0.0-rc.1", 1},
		{"2.0.0-1", "2.0.0-alpha", -1},
		{"2.0.0-alpha.1+build.1", "2.0.0-alpha.1+build.9", 0},
	}
	for _, tc := range cases {
		got, err := compareVersions(tc.current, tc.latest)
		if err != nil {
			t.Errorf("compareVersions(%q, %q) unexpected error: %v", tc.current, tc.latest, err)
			continue
		}
		if got != tc.want {
			t.Errorf("compareVersions(%q, %q) = %d, want %d", tc.current, tc.latest, got, tc.want)
		}
	}
	invalids := []string{
		"", "v", "2", "2.0", "2.0.0.1",
		"02.0.0", "2.01.0", "2.0.01",
		"2.0.0-", "2.0.0-alpha..1", "2.0.0-01", "2.0.0-alpha_1",
		"2.0.0+", "2.0.0+a+b", "2.0.0+build..1",
		"-1.0.0", "2.-1.0",
	}
	for _, raw := range invalids {
		if _, err := parseSemver(raw); err == nil {
			t.Errorf("parseSemver(%q) expected error, got nil", raw)
		}
	}
}

func TestCheckUpdateStates(t *testing.T) {
	orig := currentVersion
	currentVersion = "2.2.0"
	t.Cleanup(func() { currentVersion = orig })
	cases := []struct {
		name      string
		tag       string
		htmlURL   string
		body      string
		wantHas   bool
		wantURL   string
		wantNotes string
	}{
		{
			name:      "newer release",
			tag:       "v2.3.0",
			htmlURL:   "https://github.com/sky121666/sky-ledger/releases/tag/v2.3.0",
			body:      "  新增 AI 托盘入口与更新检查  ",
			wantHas:   true,
			wantURL:   "https://github.com/sky121666/sky-ledger/releases/tag/v2.3.0",
			wantNotes: "新增 AI 托盘入口与更新检查",
		},
		{
			name:    "same version",
			tag:     "v2.2.0",
			htmlURL: "https://github.com/sky121666/sky-ledger/releases/tag/v2.2.0",
			wantHas: false,
			wantURL: "https://github.com/sky121666/sky-ledger/releases/tag/v2.2.0",
		},
		{
			name:    "older version",
			tag:     "1.9.5",
			htmlURL: "https://github.com/sky121666/sky-ledger/releases/tag/v1.9.5",
			wantHas: false,
			wantURL: "https://github.com/sky121666/sky-ledger/releases/tag/v1.9.5",
		},
		{
			name:    "prerelease of current version",
			tag:     "v2.2.0-rc.2",
			htmlURL: "https://github.com/sky121666/sky-ledger/releases/tag/v2.2.0-rc.2",
			wantHas: false,
			wantURL: "https://github.com/sky121666/sky-ledger/releases/tag/v2.2.0-rc.2",
		},
		{
			name:    "prerelease of newer version",
			tag:     "2.3.0-beta.1",
			htmlURL: "",
			wantHas: true,
			wantURL: defaultReleasePageURL,
		},
		{
			name:    "unsafe url falls back to default",
			tag:     "v2.4.0",
			htmlURL: "javascript:alert(1)",
			wantHas: true,
			wantURL: defaultReleasePageURL,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			var gotAccept, gotUA string
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				gotAccept = r.Header.Get("Accept")
				gotUA = r.Header.Get("User-Agent")
				w.Header().Set("Content-Type", "application/json")
				_ = json.NewEncoder(w).Encode(map[string]string{
					"tag_name": tc.tag,
					"html_url": tc.htmlURL,
					"body":     tc.body,
				})
			}))
			defer srv.Close()

			svc := &desktopService{
				updateEndpoint: srv.URL,
				httpClient:     srv.Client(),
			}
			info, err := svc.CheckUpdate()
			if err != nil {
				t.Fatalf("CheckUpdate() error: %v", err)
			}
			if gotAccept != "application/vnd.github+json" {
				t.Errorf("Accept header = %q, want application/vnd.github+json", gotAccept)
			}
			if gotUA != "sky-ledger-desktop/"+currentVersion {
				t.Errorf("User-Agent header = %q, want sky-ledger-desktop/%s", gotUA, currentVersion)
			}
			if info.Current != currentVersion {
				t.Errorf("Current = %q, want %q", info.Current, currentVersion)
			}
			if info.Latest != tc.tag {
				t.Errorf("Latest = %q, want %q", info.Latest, tc.tag)
			}
			if info.HasUpdate != tc.wantHas {
				t.Errorf("HasUpdate = %t, want %t", info.HasUpdate, tc.wantHas)
			}
			if info.URL != tc.wantURL {
				t.Errorf("URL = %q, want %q", info.URL, tc.wantURL)
			}
			if info.Notes != tc.wantNotes {
				t.Errorf("Notes = %q, want %q", info.Notes, tc.wantNotes)
			}
		})
	}
}

func TestCheckUpdateErrors(t *testing.T) {
	t.Run("http status error", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			http.Error(w, "rate limited", http.StatusForbidden)
		}))
		defer srv.Close()
		if _, err := checkUpdate(context.Background(), srv.URL, currentVersion, srv.Client()); err == nil || !strings.Contains(err.Error(), "403") {
			t.Fatalf("expected HTTP 403 error, got %v", err)
		}
	})

	t.Run("invalid json", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			_, _ = w.Write([]byte("{not-json"))
		}))
		defer srv.Close()
		if _, err := checkUpdate(context.Background(), srv.URL, currentVersion, srv.Client()); err == nil {
			t.Fatal("expected JSON decode error, got nil")
		}
	})

	t.Run("missing tag_name", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			_, _ = w.Write([]byte(`{"html_url":"https://example.com"}`))
		}))
		defer srv.Close()
		if _, err := checkUpdate(context.Background(), srv.URL, currentVersion, srv.Client()); err == nil {
			t.Fatal("expected missing tag_name error, got nil")
		}
	})

	t.Run("invalid tag_name semver", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			_, _ = w.Write([]byte(`{"tag_name":"release-latest"}`))
		}))
		defer srv.Close()
		if _, err := checkUpdate(context.Background(), srv.URL, currentVersion, srv.Client()); err == nil {
			t.Fatal("expected invalid semver error, got nil")
		}
	})

	t.Run("timeout", func(t *testing.T) {
		release := make(chan struct{})
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			select {
			case <-release:
			case <-time.After(2 * time.Second):
			}
		}))
		defer func() {
			close(release)
			srv.Close()
		}()
		client := &http.Client{Timeout: 50 * time.Millisecond}
		if _, err := checkUpdate(context.Background(), srv.URL, currentVersion, client); err == nil {
			t.Fatal("expected timeout error, got nil")
		}
	})

	t.Run("oversized response", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			_, _ = w.Write([]byte(`{"tag_name":"v2.1.0","body":"`))
			_, _ = w.Write([]byte(strings.Repeat("a", maxReleaseBodyBytes)))
			_, _ = w.Write([]byte(`"}`))
		}))
		defer srv.Close()
		if _, err := checkUpdate(context.Background(), srv.URL, currentVersion, srv.Client()); err == nil {
			t.Fatal("expected oversized response error, got nil")
		}
	})
}

func TestFormatReleaseNotes(t *testing.T) {
	short := "  修复若干问题  "
	if got := formatReleaseNotes(short); got != "修复若干问题" {
		t.Errorf("got %q, want %q", got, "修复若干问题")
	}
	long := strings.Repeat("更", maxReleaseNotesRunes+10)
	got := formatReleaseNotes(long)
	if !strings.HasSuffix(got, "…") {
		t.Errorf("expected ellipsis suffix, got %q", got)
	}
	if len([]rune(got)) != maxReleaseNotesRunes+1 {
		t.Errorf("rune count = %d, want %d", len([]rune(got)), maxReleaseNotesRunes+1)
	}
}

func TestCheckUpdateEnvOverride(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]string{
			"tag_name": "v2.5.0",
			"html_url": "https://mirror.example/releases/v2.5.0",
			"body":     "mirror release",
		})
	}))
	defer srv.Close()

	t.Setenv("LEDGER_RELEASE_API_URL", srv.URL)
	info, err := checkUpdate(context.Background(), "", currentVersion, srv.Client())
	if err != nil {
		t.Fatalf("checkUpdate with LEDGER_RELEASE_API_URL error: %v", err)
	}
	if !info.HasUpdate || info.Latest != "v2.5.0" || info.URL != "https://mirror.example/releases/v2.5.0" {
		t.Fatalf("unexpected UpdateInfo: %+v", info)
	}
}

type fakePendingUpdate struct {
	version    string
	installErr error
	steps      [][2]int64
}

func (f *fakePendingUpdate) Version() string { return f.version }

func (f *fakePendingUpdate) Install(_ context.Context, progress func(downloaded, total int64)) error {
	for _, s := range f.steps {
		if progress != nil {
			progress(s[0], s[1])
		}
	}
	return f.installErr
}

type fakeUpdaterRunner struct {
	enabled      bool
	rolledBack   string
	prereleases  bool
	checkUpdate  pendingUpdateHandle
	checkErr     error
	relaunchCnt  int
	rolledCalls  int
}

func (f *fakeUpdaterRunner) Enabled() bool { return f.enabled }
func (f *fakeUpdaterRunner) RolledBack() string {
	f.rolledCalls++
	if f.rolledCalls == 1 {
		return f.rolledBack
	}
	return ""
}
func (f *fakeUpdaterRunner) SetPrereleases(on bool) { f.prereleases = on }
func (f *fakeUpdaterRunner) Check(context.Context) (pendingUpdateHandle, error) {
	return f.checkUpdate, f.checkErr
}
func (f *fakeUpdaterRunner) Relaunch() { f.relaunchCnt++ }

func TestCheckUpdateAssetsAndMetadata(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"tag_name":     "v2.3.0",
			"html_url":     "https://github.com/sky121666/sky-ledger/releases/tag/v2.3.0",
			"body":         "Release notes",
			"published_at": "2026-12-27T00:00:00Z",
			"assets": []map[string]any{
				{
					"name":                 "sky-ledger-2.3.0.apk",
					"browser_download_url": "https://github.com/sky121666/sky-ledger/releases/download/v2.3.0/sky-ledger-2.3.0.apk",
					"size":                 1000,
				},
				{
					"name":                 "sky-ledger-2.3.0-arm64.apk",
					"browser_download_url": "https://github.com/sky121666/sky-ledger/releases/download/v2.3.0/sky-ledger-2.3.0-arm64.apk",
					"size":                 2048,
					"digest":               "sha256:ABCDEF0123456789",
				},
				{
					"name":                 "sky-ledger-2.3.0.ipa",
					"browser_download_url": "https://github.com/sky121666/sky-ledger/releases/download/v2.3.0/sky-ledger-2.3.0.ipa",
					"size":                 3072,
				},
				{
					"name":                 "sky-ledger-2.3.0-arm64.dmg",
					"browser_download_url": "https://github.com/sky121666/sky-ledger/releases/download/v2.3.0/sky-ledger-2.3.0-arm64.dmg",
					"size":                 4096,
					"digest":               "sha256:112233",
				},
				{
					"name":                 "sky-ledger-2.3.0-amd64-setup.exe",
					"browser_download_url": "https://github.com/sky121666/sky-ledger/releases/download/v2.3.0/sky-ledger-2.3.0-amd64-setup.exe",
					"size":                 5120,
				},
			},
		})
	}))
	defer srv.Close()

	runner := &fakeUpdaterRunner{enabled: true, rolledBack: "2.2.9"}
	svc := &desktopService{
		updateEndpoint: srv.URL,
		httpClient:     srv.Client(),
		updater:        runner,
	}
	info, err := svc.CheckUpdate()
	if err != nil {
		t.Fatalf("CheckUpdate() error: %v", err)
	}
	if !info.CanAutoUpdate || info.Channel != "stable" || info.RolledBack != "2.2.9" || info.PublishedAt != "2026-12-27T00:00:00Z" {
		t.Fatalf("unexpected metadata: %+v", info)
	}
	if info.Assets == nil || info.Assets.AndroidAPK == nil || info.Assets.IOSIPA == nil || info.Assets.MacOSDMG == nil || info.Assets.WindowsEXE == nil {
		t.Fatalf("missing expected assets: %+v", info.Assets)
	}
	if info.Assets.AndroidAPK.Name != "sky-ledger-2.3.0-arm64.apk" || info.Assets.AndroidAPK.SHA256 != "abcdef0123456789" {
		t.Errorf("unexpected AndroidAPK asset: %+v", info.Assets.AndroidAPK)
	}
	if info.Assets.MacOSDMG.SHA256 != "112233" || info.Assets.WindowsEXE.Name != "sky-ledger-2.3.0-amd64-setup.exe" {
		t.Errorf("unexpected desktop assets: dmg=%+v exe=%+v", info.Assets.MacOSDMG, info.Assets.WindowsEXE)
	}
	// Second CheckUpdate should retain cached RolledBack version even though mygo.Updater.RolledBack() is once-only.
	info2, err := svc.CheckUpdate()
	if err != nil || info2.RolledBack != "2.2.9" {
		t.Errorf("second CheckUpdate rolled_back = %q (err=%v), want 2.2.9", info2.RolledBack, err)
	}
}

func TestSetUpdateChannelBeta(t *testing.T) {
	orig := currentVersion
	currentVersion = "2.2.0"
	t.Cleanup(func() { currentVersion = orig })
	var requestedPath string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requestedPath = r.URL.RequestURI()
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode([]map[string]any{
			{"tag_name": "v2.4.0-beta.2", "draft": true, "prerelease": true, "html_url": "https://example.com/draft"},
			{"tag_name": "v2.3.0-beta.1", "draft": false, "prerelease": true, "html_url": "https://example.com/beta1"},
			{"tag_name": "v2.3.0-beta.3", "draft": false, "prerelease": true, "html_url": "https://example.com/beta3"},
			{"tag_name": "v2.2.0", "draft": false, "prerelease": false, "html_url": "https://example.com/stable"},
		})
	}))
	defer srv.Close()

	runner := &fakeUpdaterRunner{}
	svc := &desktopService{
		updateEndpoint: srv.URL + "/releases/latest",
		httpClient:     srv.Client(),
		updater:        runner,
	}
	if got := svc.SetUpdateChannel("beta"); got != "beta" {
		t.Fatalf("SetUpdateChannel(beta) = %q, want beta", got)
	}
	if !runner.prereleases {
		t.Error("expected mygo.Updater.SetPrereleases(true)")
	}
	info, err := svc.CheckUpdate()
	if err != nil {
		t.Fatalf("CheckUpdate() beta error: %v", err)
	}
	if requestedPath != "/releases?per_page=10" {
		t.Errorf("requested path = %q, want /releases?per_page=10", requestedPath)
	}
	if info.Latest != "v2.3.0-beta.3" || !info.HasUpdate || info.Channel != "beta" {
		t.Errorf("unexpected beta UpdateInfo: %+v", info)
	}
	if got := svc.SetUpdateChannel("unknown"); got != "stable" || runner.prereleases {
		t.Errorf("SetUpdateChannel(unknown) = %q, prereleases=%v; want stable, false", got, runner.prereleases)
	}
}

func TestInstallUpdateManualFallback(t *testing.T) {
	orig := currentVersion
	currentVersion = "2.2.0"
	t.Cleanup(func() { currentVersion = orig })
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]string{
			"tag_name": "v2.3.0",
			"html_url": "https://github.com/sky121666/sky-ledger/releases/tag/v2.3.0",
		})
	}))
	defer srv.Close()

	svc := &desktopService{
		updateEndpoint: srv.URL,
		httpClient:     srv.Client(),
		updater:        &fakeUpdaterRunner{enabled: false},
	}
	res, err := svc.InstallUpdate()
	if err != nil {
		t.Fatalf("InstallUpdate() error: %v", err)
	}
	if res.Status != "manual" || res.URL != "https://github.com/sky121666/sky-ledger/releases/tag/v2.3.0" {
		t.Errorf("unexpected manual result: %+v", res)
	}
}

func TestInstallUpdateAutoFlow(t *testing.T) {
	var events []UpdateProgress
	runner := &fakeUpdaterRunner{
		enabled: true,
		checkUpdate: &fakePendingUpdate{
			version: "2.3.0",
			steps:   [][2]int64{{50, 100}, {100, 100}},
		},
	}
	svc := &desktopService{
		updater: runner,
		emitProgress: func(p UpdateProgress) {
			events = append(events, p)
		},
	}
	res, err := svc.InstallUpdate()
	if err != nil {
		t.Fatalf("InstallUpdate() error: %v", err)
	}
	if res.Status != "relaunching" || res.Version != "2.3.0" {
		t.Errorf("unexpected result: %+v", res)
	}
	if runner.relaunchCnt != 1 {
		t.Errorf("relaunch count = %d, want 1", runner.relaunchCnt)
	}
	if len(events) < 4 {
		t.Fatalf("expected >=4 progress events, got %+v", events)
	}
	if events[0].Stage != "checking" || events[len(events)-1].Stage != "relaunching" {
		t.Errorf("unexpected progress stages: %+v", events)
	}
	if updateProgressEvent.Name() != "ledger:update-progress" {
		t.Errorf("updateProgressEvent.Name() = %q, want ledger:update-progress", updateProgressEvent.Name())
	}
}
