package main

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"testing"

	skyledgermobile "sky-ledger-desktop/plugins/skyledger-mobile"
)

type stubMobileCaller struct {
	calls []struct {
		method string
		args   any
	}
	reply map[string]string
	err   error
}

func (s *stubMobileCaller) Call(_ context.Context, method string, args, reply any) error {
	s.calls = append(s.calls, struct {
		method string
		args   any
	}{method: method, args: args})
	if s.err != nil {
		return s.err
	}
	if reply != nil {
		if raw, ok := s.reply[method]; ok {
			return json.Unmarshal([]byte(raw), reply)
		}
	}
	return nil
}

func TestMyGoUnifiedConfig(t *testing.T) {
	raw, err := os.ReadFile("mygo.json")
	if err != nil {
		t.Fatal(err)
	}
	var cfg struct {
		Identifier   string   `json:"identifier"`
		FrontendDist string   `json:"frontendDist"`
		URLSchemes   []string `json:"urlSchemes"`
		MacOS        struct {
			SigningIdentity string `json:"signingIdentity"`
		} `json:"macos"`
		IOS struct {
			Identifier           string `json:"identifier"`
			MinimumSystemVersion string `json:"minimumSystemVersion"`
			Extensions           []any  `json:"extensions"`
		} `json:"ios"`
		Android struct {
			Identifier        string `json:"identifier"`
			MinSdk            int    `json:"minSdk"`
			ExtractNativeLibs bool   `json:"extractNativeLibs"`
		} `json:"android"`
	}
	if err := json.Unmarshal(raw, &cfg); err != nil {
		t.Fatal(err)
	}
	if cfg.Identifier != "com.skyapp.skyledger" {
		t.Errorf("identifier = %q, want com.skyapp.skyledger", cfg.Identifier)
	}
	if !slices.Contains(cfg.URLSchemes, "skyledger") {
		t.Errorf("urlSchemes = %v, missing skyledger", cfg.URLSchemes)
	}
	if cfg.MacOS.SigningIdentity != "-" {
		t.Errorf("macos.signingIdentity = %q, want -", cfg.MacOS.SigningIdentity)
	}
	if cfg.IOS.Identifier != "com.skyapp.skyledger" {
		t.Errorf("ios.identifier = %q, want com.skyapp.skyledger", cfg.IOS.Identifier)
	}
	if cfg.IOS.Extensions == nil {
		t.Error("ios.extensions placeholder missing")
	}
	if cfg.Android.Identifier != "com.skyapp.skyledger" {
		t.Errorf("android.identifier = %q, want com.skyapp.skyledger", cfg.Android.Identifier)
	}
	if cfg.FrontendDist != "" {
		t.Errorf("frontendDist = %q, want empty (desktop/embed_frontend.go embeds webdist once)", cfg.FrontendDist)
	}
	if cfg.Android.MinSdk != 26 {
		t.Errorf("android.minSdk = %d, want 26", cfg.Android.MinSdk)
	}
	if !cfg.Android.ExtractNativeLibs {
		t.Error("android.extractNativeLibs = false, want true for compressed APK JNI libraries")
	}
}

func TestSkyLedgerMobilePluginManifest(t *testing.T) {
	pluginDir := filepath.Join("plugins", "skyledger-mobile")
	raw, err := os.ReadFile(filepath.Join(pluginDir, "mygo-plugin.json"))
	if err != nil {
		t.Fatal(err)
	}
	var manifest struct {
		Mobile struct {
			ID  string `json:"id"`
			IOS struct {
				Sources    []string       `json:"sources"`
				Class      string         `json:"class"`
				Frameworks []string       `json:"frameworks"`
				Entitlements map[string]any `json:"entitlements"`
			} `json:"ios"`
			Android struct {
				Sources     []string `json:"sources"`
				Class       string   `json:"class"`
				Permissions []string `json:"permissions"`
				Application []string `json:"application"`
			} `json:"android"`
		} `json:"mobile"`
	}
	if err := json.Unmarshal(raw, &manifest); err != nil {
		t.Fatal(err)
	}
	validName := regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_]*$`)
	if !validName.MatchString(manifest.Mobile.ID) || manifest.Mobile.ID != skyledgermobile.PluginID {
		t.Fatalf("mobile.id = %q, want %q", manifest.Mobile.ID, skyledgermobile.PluginID)
	}
	if !validName.MatchString(manifest.Mobile.IOS.Class) {
		t.Errorf("invalid ios.class %q", manifest.Mobile.IOS.Class)
	}
	if !validName.MatchString(manifest.Mobile.Android.Class) {
		t.Errorf("invalid android.class %q", manifest.Mobile.Android.Class)
	}
	if !slices.Contains(manifest.Mobile.Android.Permissions, "REQUEST_INSTALL_PACKAGES") {
		t.Errorf("android.permissions = %v, missing REQUEST_INSTALL_PACKAGES", manifest.Mobile.Android.Permissions)
	}
	joinedApp := ""
	for _, frag := range manifest.Mobile.Android.Application {
		joinedApp += frag
	}
	for _, want := range []string{
		`android:name="dev.mygo.PaymentNotificationService"`,
		`android:permission="android.permission.BIND_NOTIFICATION_LISTENER_SERVICE"`,
		`android.service.notification.NotificationListenerService`,
	} {
		if !regexp.MustCompile(regexp.QuoteMeta(want)).MatchString(joinedApp) {
			t.Errorf("android.application missing %q: %s", want, joinedApp)
		}
	}
	for _, pat := range append(manifest.Mobile.IOS.Sources, manifest.Mobile.Android.Sources...) {
		matches, err := filepath.Glob(filepath.Join(pluginDir, filepath.FromSlash(pat)))
		if err != nil || len(matches) == 0 {
			t.Errorf("source pattern %q matched no files (err=%v)", pat, err)
		}
	}
	for _, wantFile := range []string{
		"SkyLedgerMobilePlugin.kt",
		"PaymentNotificationParser.kt",
		"PaymentNotificationService.kt",
	} {
		if _, err := os.Stat(filepath.Join(pluginDir, "android", wantFile)); err != nil {
			t.Errorf("missing android source %s: %v", wantFile, err)
		}
	}
}

func TestMobileBridgeDesktopFallback(t *testing.T) {
	bridge := newMobileBridge(nil)
	if bridge.Available() {
		t.Skip("running on mobile platform")
	}
	ctx := context.Background()
	if insets, err := bridge.SafeArea(ctx); err != nil || insets != (skyledgermobile.SafeAreaInsets{}) {
		t.Errorf("SafeArea() = %+v, %v; want zero insets, nil", insets, err)
	}
	if _, err := bridge.AppGroupContainerPath(ctx, ""); !errors.Is(err, ErrMobileUnsupported) {
		t.Errorf("AppGroupContainerPath err = %v, want ErrUnsupported", err)
	}
	if err := bridge.ReloadWidgets(ctx); !errors.Is(err, ErrMobileUnsupported) {
		t.Errorf("ReloadWidgets err = %v, want ErrUnsupported", err)
	}
	if _, err := bridge.PrintPage(ctx, ""); !errors.Is(err, ErrMobileUnsupported) {
		t.Errorf("PrintPage err = %v, want ErrUnsupported", err)
	}
	if err := bridge.SetPendingNotificationScope(ctx, "u1"); !errors.Is(err, ErrMobileUnsupported) {
		t.Errorf("SetPendingNotificationScope err = %v, want ErrUnsupported", err)
	}
	if _, err := bridge.PeekPendingNotifications(ctx, "u1"); !errors.Is(err, ErrMobileUnsupported) {
		t.Errorf("PeekPendingNotifications err = %v, want ErrUnsupported", err)
	}
	if err := bridge.AckPendingNotifications(ctx, "u1", []string{"h1"}); !errors.Is(err, ErrMobileUnsupported) {
		t.Errorf("AckPendingNotifications err = %v, want ErrUnsupported", err)
	}
	if _, err := bridge.InstallApk(ctx, "https://github.com/sky121666/sky-ledger/releases/download/v2.3.0/app.apk", ""); !errors.Is(err, ErrMobileUnsupported) {
		t.Errorf("InstallApk err = %v, want ErrUnsupported", err)
	}
	if err := bridge.OpenExternalUrl(ctx, "https://github.com/sky121666/sky-ledger/releases/latest"); !errors.Is(err, ErrMobileUnsupported) {
		t.Errorf("OpenExternalUrl err = %v, want ErrUnsupported", err)
	}
	if _, err := bridge.InstallApk(ctx, "javascript:alert(1)", ""); err == nil || errors.Is(err, ErrMobileUnsupported) {
		t.Errorf("InstallApk invalid url err = %v, want validation error", err)
	}
	if err := bridge.OpenExternalUrl(ctx, "file:///etc/passwd"); err == nil || errors.Is(err, ErrMobileUnsupported) {
		t.Errorf("OpenExternalUrl invalid scheme err = %v, want validation error", err)
	}
}

func TestMobileBridgeDelegation(t *testing.T) {
	stub := &stubMobileCaller{
		reply: map[string]string{
			"appGroupContainerPath":    `{"path":"/var/mobile/Containers/Shared/AppGroup/test"}`,
			"printPage":                `{"status":"presented"}`,
			"peekPendingNotifications": `{"scope":"u1","items":[{"hash":"abc","amount_cents":1280,"merchant":"Cafe","source":"com.tencent.mm","created_at":"2026-12-26T00:00:00Z"}]}`,
			"safeArea":                 `{"top":44,"right":0,"bottom":34,"left":0}`,
			"installApk":               `{"status":"installer_launched"}`,
			"openExternalUrl":          `{"opened":true}`,
		},
	}
	bridge := newMobileBridge(stub)
	ctx := context.Background()

	path, err := bridge.AppGroupContainerPath(ctx, "")
	if err != nil || path != "/var/mobile/Containers/Shared/AppGroup/test" {
		t.Fatalf("AppGroupContainerPath = %q, %v", path, err)
	}
	if err := bridge.ReloadWidgets(ctx); err != nil {
		t.Fatalf("ReloadWidgets: %v", err)
	}
	status, err := bridge.PrintPage(ctx, "")
	if err != nil || status != "presented" {
		t.Fatalf("PrintPage = %q, %v", status, err)
	}
	if err := bridge.SetPendingNotificationScope(ctx, "u1"); err != nil {
		t.Fatalf("SetPendingNotificationScope: %v", err)
	}
	pending, err := bridge.PeekPendingNotifications(ctx, "u1")
	if err != nil || pending.Scope != "u1" || len(pending.Items) != 1 || pending.Items[0].AmountCents != 1280 {
		t.Fatalf("PeekPendingNotifications = %+v, %v", pending, err)
	}
	if err := bridge.AckPendingNotifications(ctx, "u1", []string{"abc"}); err != nil {
		t.Fatalf("AckPendingNotifications: %v", err)
	}
	insets, err := bridge.SafeArea(ctx)
	if err != nil || insets.Top != 44 || insets.Bottom != 34 {
		t.Fatalf("SafeArea = %+v, %v", insets, err)
	}
	installRes, err := bridge.InstallApk(ctx, "https://github.com/sky121666/sky-ledger/releases/download/v2.3.0/app.apk", "ABCDEF")
	if err != nil || installRes.Status != "installer_launched" {
		t.Fatalf("InstallApk = %+v, %v", installRes, err)
	}
	if err := bridge.OpenExternalUrl(ctx, "itms-apps://apps.apple.com/app/id123456"); err != nil {
		t.Fatalf("OpenExternalUrl = %v", err)
	}
	if len(stub.calls) != 9 {
		t.Errorf("expected 9 plugin calls, got %d", len(stub.calls))
	}
}

func TestLedgerEventAndLifecycleHooks(t *testing.T) {
	if got := ledgerEvent.Name(); got != "ledger:event" {
		t.Errorf("ledgerEvent.Name() = %q, want ledger:event", got)
	}
	evt := newLedgerEvent(ledgerEventResume, "power")
	if evt.Type != "resume" || evt.Source != "power" || evt.Timestamp == "" {
		t.Errorf("unexpected event: %+v", evt)
	}
	off := registerLifecycleHooks(newLifecycleController(func(LedgerEvent) {}))
	off()
}
