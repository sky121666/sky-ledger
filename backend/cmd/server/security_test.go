package main

import (
	"context"
	"crypto/rand"
	"crypto/tls"
	"encoding/hex"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"sky-ledger/internal/modules/ai"
	"sky-ledger/internal/modules/notifications"
	"sky-ledger/internal/platform/auth"
	"sky-ledger/internal/platform/config"
	"sky-ledger/internal/platform/crypto"
	"sky-ledger/internal/platform/db"
)

func TestBuildPostgresDSNEscapesSpecialCharacters(t *testing.T) {
	pw := "p@ss:/?#%word!"
	dsn := config.BuildPostgresDSN("postgres", "5432", "ledger_u", pw, "ledger_db", "disable")
	u, err := url.Parse(dsn)
	if err != nil {
		t.Fatal(err)
	}
	gotPw, ok := u.User.Password()
	if !ok || gotPw != pw {
		t.Fatalf("password mismatch: got %q ok=%v want %q", gotPw, ok, pw)
	}
	if u.Host != "postgres:5432" || u.Path != "/ledger_db" {
		t.Fatalf("unexpected host/path: %s %s", u.Host, u.Path)
	}
	v6 := config.BuildPostgresDSN("::1", "5432", "ledger_u", "pw", "ledger_db", "disable")
	u6, err := url.Parse(v6)
	if err != nil || u6.Host != "[::1]:5432" {
		t.Fatalf("invalid IPv6 DSN %q: host=%q err=%v", v6, u6.Host, err)
	}
}

func TestSecretsEncryptedAtRestAndLegacyMigrated(t *testing.T) {
	d, err := db.Open(t.TempDir() + "/enc.db")
	if err != nil {
		t.Fatal(err)
	}
	defer d.Close()
	cfg := config.Load()
	cfg.Mode = "test"
	r := router(d, cfg)
	w := httptest.NewRecorder()
	req := httptest.NewRequest("POST", "/api/v1/auth/init", strings.NewReader(`{"username":"Sky","password":"abcdef"}`))
	r.ServeHTTP(w, req)
	tok := Str(Decode(w.Body.String())["token"])

	do := func(method, path, body string) (int, object) {
		rq := httptest.NewRequest(method, "/api/v1"+path, strings.NewReader(body))
		rq.Header.Set("Authorization", "Bearer "+tok)
		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, rq)
		return rec.Code, Decode(rec.Body.String())
	}

	// Save legacy plaintext records first.
	code, _ := do("POST", "/ai/providers", `{"name":"p","model":"m","base_url":"https://example.invalid/v1","api_key":"sk-legacy-plain-1234","is_default":true,"allow_data_upload":true}`)
	eq(t, code, 201)
	code, _ = do("POST", "/notifications/channels", `{"type":"webhook","name":"w","events":["budget_alert"],"schedule_hour":-1,"config":{"webhook_url":"https://example.invalid/secret-hook"}}`)
	eq(t, code, 201)

	// Enable Vault and run in-place migration.
	keyBytes := make([]byte, 32)
	_, _ = rand.Read(keyBytes)
	v, err := crypto.NewVault(hex.EncodeToString(keyBytes))
	if err != nil {
		t.Fatal(err)
	}
	d.SetVault(v)
	if err = ai.EncryptPlaintextSecrets(context.Background(), d); err != nil {
		t.Fatal(err)
	}
	if err = notifications.EncryptPlaintextSecrets(context.Background(), d); err != nil {
		t.Fatal(err)
	}

	var storedAI, storedNotify string
	if err = d.RO.QueryRow("select api_key from providers where id=1").Scan(&storedAI); err != nil {
		t.Fatal(err)
	}
	if err = d.RO.QueryRow("select config from notification_channels where id=1").Scan(&storedNotify); err != nil {
		t.Fatal(err)
	}
	if !crypto.IsEncrypted(storedAI) || strings.Contains(storedAI, "sk-legacy-plain-1234") {
		t.Fatalf("AI key was not encrypted in DB: %q", storedAI)
	}
	if !strings.Contains(storedNotify, crypto.Prefix) || strings.Contains(storedNotify, "secret-hook") {
		t.Fatalf("notification webhook_url was not encrypted in DB: %q", storedNotify)
	}

	// API still decrypts & redacts properly.
	_, health := do("GET", "/health", "")
	eq(t, health["encryption_enabled"], true)
	eq(t, health["schema_version"], db.CurrentSchemaVersion)
	_, provs := do("GET", "/ai/providers", "")
	eq(t, rows(provs)[0].(object)["api_key_preview"], "sk-***1234")
	_, chs := do("GET", "/notifications/channels", "")
	eq(t, rows(chs)[0].(object)["has_secret"], true)

	// Outbound AI calls (quick-entry & classify-categories) must send decrypted Bearer token, never enc:v1:.
	stubPublicDNS(t)
	oldTransport := http.DefaultTransport
	defer func() { http.DefaultTransport = oldTransport }()
	authHeaders := []string{}
	http.DefaultTransport = transport(func(req *http.Request) (*http.Response, error) {
		authHeaders = append(authHeaders, req.Header.Get("Authorization"))
		body := `{"choices":[{"message":{"content":"{\"type\":\"expense\",\"amount_cents\":1200,\"occurred_on\":\"2026-12-21\",\"remark\":\"咖啡\"}"}}]}`
		if strings.Contains(authHeaders[len(authHeaders)-1], "enc:v1:") {
			t.Errorf("outbound request leaked encrypted ciphertext in Authorization header")
		}
		if len(authHeaders) == 2 {
			body = `{"choices":[{"message":{"content":"[{\"row_key\":\"k1\",\"category_id\":1,\"confidence\":0.9}]"}}]}`
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body))}, nil
	})
	code, quickRes := do("POST", "/ai/quick-entry", `{"text":"咖啡12元"}`)
	eq(t, code, 200)
	eq(t, quickRes["source"], "ai")
	code, clsRes := do("POST", "/ai/classify-categories", `{"type":"expense","items":[{"row_key":"k1","text":"瑞幸咖啡"}]}`)
	eq(t, code, 200)
	eq(t, clsRes["available"], true)
	eq(t, authHeaders, []string{"Bearer sk-legacy-plain-1234", "Bearer sk-legacy-plain-1234"})

	// Backup/restore preserves encrypted ciphertext cleanly.
	_, snap := do("GET", "/backup/export", "")
	code, _ = do("POST", "/backup/restore", JSON(snap))
	eq(t, code, 200)
	_, provsAfter := do("GET", "/ai/providers", "")
	eq(t, rows(provsAfter)[0].(object)["api_key_preview"], "sk-***1234")
}

func TestUntrustedForwardedProtoIgnored(t *testing.T) {
	t.Cleanup(func() { auth.SetTrustedProxies(nil) })
	d, err := db.Open(t.TempDir() + "/proxy.db")
	if err != nil {
		t.Fatal(err)
	}
	defer d.Close()
	cfg := config.Config{Port: "0", Mode: "test", Secret: "test-secret", TrustedProxies: []string{"10.0.0.1/32"}, Origins: []string{}}
	r := router(d, cfg)

	untrusted := httptest.NewRequest(http.MethodPost, "/api/v1/auth/init", strings.NewReader(`{"username":"Sky","password":"abcdef"}`))
	untrusted.RemoteAddr = "203.0.113.5:12345"
	untrusted.Header.Set("X-Forwarded-Proto", "https")
	w1 := httptest.NewRecorder()
	r.ServeHTTP(w1, untrusted)
	eq(t, w1.Code, 201)
	if w1.Result().Cookies()[0].Secure {
		t.Fatal("untrusted client spoofed Secure cookie via X-Forwarded-Proto")
	}

	trusted := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login", strings.NewReader(`{"username":"Sky","password":"abcdef"}`))
	trusted.RemoteAddr = "10.0.0.1:44321"
	trusted.Header.Set("X-Forwarded-Proto", "https")
	w2 := httptest.NewRecorder()
	r.ServeHTTP(w2, trusted)
	eq(t, w2.Code, 200)
	if !w2.Result().Cookies()[0].Secure {
		t.Fatal("trusted proxy X-Forwarded-Proto: https did not set Secure cookie")
	}
}

func TestProductionSecurityConfigValidation(t *testing.T) {
	validKey := strings.Repeat("a", 64)
	validSecret := strings.Repeat("s", 32)
	base := config.Config{
		DBDriver:                  "postgres",
		DBDSN:                     "postgres://ledger:strong-pw-12345@postgres:5432/ledger?sslmode=disable",
		Secret:                    validSecret,
		EncryptionKey:             validKey,
		RequireProductionSecurity: true,
	}
	if err := base.Validate(); err != nil {
		t.Fatalf("expected valid config, got %v", err)
	}

	cases := []struct {
		name   string
		mutate func(*config.Config)
	}{
		{"generated jwt", func(c *config.Config) { c.JWTSecretGenerated = true }},
		{"short jwt", func(c *config.Config) { c.Secret = "too-short" }},
		{"weak jwt", func(c *config.Config) { c.Secret = "change-me" }},
		{"missing encryption key", func(c *config.Config) { c.EncryptionKey = "" }},
		{"empty pg password", func(c *config.Config) { c.DBDSN = "postgres://ledger@postgres:5432/ledger?sslmode=disable" }},
		{"weak pg password", func(c *config.Config) { c.DBDSN = "postgres://ledger:change-me@postgres:5432/ledger?sslmode=disable" }},
		{"invalid dsn", func(c *config.Config) { c.DBDSN = "://bad-dsn" }},
		{"partial tls", func(c *config.Config) { c.TLSCertFile = "/tmp/cert.pem" }},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			cfg := base
			tc.mutate(&cfg)
			if err := cfg.Validate(); err == nil {
				t.Fatalf("expected validation error for %s", tc.name)
			}
		})
	}
}

func TestRequireHTTPSMiddleware(t *testing.T) {
	d, err := db.Open(t.TempDir() + "/https.db")
	if err != nil {
		t.Fatal(err)
	}
	defer d.Close()
	cfg := config.Config{
		Port:           "0",
		Mode:           "test",
		Secret:         strings.Repeat("k", 32),
		TrustedProxies: []string{"10.0.0.1/32"},
		RequireHTTPS:   true,
	}
	r := router(d, cfg)

	for _, path := range []string{"/api/v1/auth/status", "/"} {
		req := httptest.NewRequest(http.MethodGet, path, nil)
		req.RemoteAddr = "203.0.113.9:1234"
		w := httptest.NewRecorder()
		r.ServeHTTP(w, req)
		eq(t, w.Code, http.StatusForbidden)
	}

	spoof := httptest.NewRequest(http.MethodGet, "/api/v1/auth/status", nil)
	spoof.RemoteAddr = "203.0.113.9:1234"
	spoof.Header.Set("X-Forwarded-Proto", "https")
	wSpoof := httptest.NewRecorder()
	r.ServeHTTP(wSpoof, spoof)
	eq(t, wSpoof.Code, http.StatusForbidden)

	health := httptest.NewRequest(http.MethodGet, "/api/v1/health", nil)
	health.RemoteAddr = "127.0.0.1:4567"
	wHealth := httptest.NewRecorder()
	r.ServeHTTP(wHealth, health)
	eq(t, wHealth.Code, http.StatusOK)

	proxied := httptest.NewRequest(http.MethodGet, "/api/v1/auth/status", nil)
	proxied.RemoteAddr = "10.0.0.1:44321"
	proxied.Header.Set("X-Forwarded-Proto", "https")
	wProxied := httptest.NewRecorder()
	r.ServeHTTP(wProxied, proxied)
	eq(t, wProxied.Code, http.StatusOK)
	eq(t, wProxied.Header().Get("X-Content-Type-Options"), "nosniff")
	eq(t, wProxied.Header().Get("Strict-Transport-Security"), "max-age=31536000; includeSubDomains")

	directTLS := httptest.NewRequest(http.MethodGet, "/api/v1/auth/status", nil)
	directTLS.RemoteAddr = "203.0.113.9:443"
	directTLS.TLS = &tls.ConnectionState{}
	wTLS := httptest.NewRecorder()
	r.ServeHTTP(wTLS, directTLS)
	eq(t, wTLS.Code, http.StatusOK)
	eq(t, wTLS.Header().Get("Strict-Transport-Security"), "max-age=31536000; includeSubDomains")
}
