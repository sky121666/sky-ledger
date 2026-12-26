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
