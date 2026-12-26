package notifications

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"sky-ledger/internal/platform/netguard"
)

func TestValidateTelegramChannel(t *testing.T) {
	validCases := []struct {
		name string
		cfg  map[string]any
	}{
		{
			name: "numeric chat id default base",
			cfg:  map[string]any{"bot_token": "123456:ABC-DEF_1234", "chat_id": "987654321"},
		},
		{
			name: "negative group chat id with custom https proxy",
			cfg:  map[string]any{"bot_token": "123456:ABC-DEF_1234", "chat_id": "-1001234567890", "api_base": "https://tg-proxy.example.com"},
		},
		{
			name: "channel username",
			cfg:  map[string]any{"bot_token": "123456:ABC-DEF_1234", "chat_id": "@my_ledger_alerts"},
		},
	}
	for _, tc := range validCases {
		t.Run(tc.name, func(t *testing.T) {
			if err := validateChannel("telegram", "Telegram 告警", []string{"budget_alert"}, 9, tc.cfg); err != nil {
				t.Fatalf("expected valid config, got %v", err)
			}
		})
	}

	invalidCases := []struct {
		name string
		cfg  map[string]any
	}{
		{name: "missing bot_token", cfg: map[string]any{"chat_id": "123456"}},
		{name: "token with slash", cfg: map[string]any{"bot_token": "123/456", "chat_id": "123456"}},
		{name: "missing chat_id", cfg: map[string]any{"bot_token": "123456:ABC"}},
		{name: "invalid chat_id text", cfg: map[string]any{"bot_token": "123456:ABC", "chat_id": "my_channel"}},
		{name: "empty channel handle", cfg: map[string]any{"bot_token": "123456:ABC", "chat_id": "@"}},
		{name: "channel handle with space", cfg: map[string]any{"bot_token": "123456:ABC", "chat_id": "@bad channel"}},
		{name: "http api_base rejected", cfg: map[string]any{"bot_token": "123456:ABC", "chat_id": "123", "api_base": "http://tg-proxy.example.com"}},
		{name: "api_base with query rejected", cfg: map[string]any{"bot_token": "123456:ABC", "chat_id": "123", "api_base": "https://tg-proxy.example.com?a=1"}},
	}
	for _, tc := range invalidCases {
		t.Run(tc.name, func(t *testing.T) {
			if err := validateChannel("telegram", "Telegram 告警", []string{"budget_alert"}, -1, tc.cfg); err == nil {
				t.Fatalf("expected error for %s, got nil", tc.name)
			}
		})
	}
}

func TestRedactAndMergeTelegramSecrets(t *testing.T) {
	cfg := map[string]any{
		"bot_token": "123456:SECRET_TOKEN_9876",
		"chat_id":   "@my_channel",
		"api_base":  "https://tg-proxy.example.com",
	}
	safe, hasSecret, preview := redactConfig(cfg)
	if !hasSecret {
		t.Fatal("expected hasSecret=true")
	}
	if safe["bot_token"] != "" {
		t.Fatalf("expected bot_token redacted, got %v", safe["bot_token"])
	}
	if safe["chat_id"] != "@my_channel" || safe["api_base"] != "https://tg-proxy.example.com" {
		t.Fatalf("expected non-secret fields preserved, got %#v", safe)
	}
	if preview != "****9876" {
		t.Fatalf("preview=%q, want ****9876", preview)
	}

	merged := mergeSecrets(cfg, map[string]any{"bot_token": "", "chat_id": "-100999"})
	if merged["bot_token"] != "123456:SECRET_TOKEN_9876" || merged["chat_id"] != "-100999" {
		t.Fatalf("unexpected merged config: %#v", merged)
	}

	sanitized := sanitizeError("request to https://api.telegram.org/bot123456:SECRET_TOKEN_9876/sendMessage failed", cfg)
	if strings.Contains(sanitized, "SECRET_TOKEN_9876") {
		t.Fatalf("expected bot_token sanitized from error: %q", sanitized)
	}
}

func TestSendTelegramSuccessAndErrorHandling(t *testing.T) {
	var gotPath string
	var gotPayload map[string]any
	responseBody := `{"ok":true,"result":{"message_id":42}}`

	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotPath = r.URL.Path
		defer r.Body.Close()
		_ = json.NewDecoder(r.Body).Decode(&gotPayload)
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(responseBody))
	}))
	defer srv.Close()

	srvURL, err := url.Parse(srv.URL)
	if err != nil {
		t.Fatal(err)
	}
	restoreDNS := netguard.SetLookupIPAddrForTest(func(context.Context, string) ([]net.IPAddr, error) {
		return []net.IPAddr{{IP: net.ParseIP("93.184.216.34")}}, nil
	})
	defer restoreDNS()

	oldTransport := http.DefaultTransport
	defer func() { http.DefaultTransport = oldTransport }()
	http.DefaultTransport = roundTripFunc(func(r *http.Request) (*http.Response, error) {
		cloned := r.Clone(r.Context())
		cloned.URL.Scheme = srvURL.Scheme
		cloned.URL.Host = srvURL.Host
		cloned.Host = srvURL.Host
		return srv.Client().Transport.RoundTrip(cloned)
	})

	cfg := map[string]any{
		"bot_token": "123456:ABC_XYZ",
		"chat_id":   "@ledger_notify",
		"api_base":  "https://tg-proxy.example.test/",
	}
	if _, err := deliver(context.Background(), "telegram", cfg, "budget_alert", "预算提醒", "本月餐饮已超支"); err != nil {
		t.Fatalf("expected telegram delivery success, got %v", err)
	}
	if gotPath != "/bot123456:ABC_XYZ/sendMessage" {
		t.Fatalf("path=%q, want /bot123456:ABC_XYZ/sendMessage", gotPath)
	}
	if gotPayload["chat_id"] != "@ledger_notify" || gotPayload["text"] != "预算提醒\n本月餐饮已超支" {
		t.Fatalf("unexpected payload: %#v", gotPayload)
	}

	// API returns ok: false
	responseBody = `{"ok":false,"error_code":400,"description":"Bad Request: chat not found"}`
	if _, err := deliver(context.Background(), "telegram", cfg, "budget_alert", "标题", "正文"); err == nil || !strings.Contains(err.Error(), "chat not found") {
		t.Fatalf("expected Telegram error description, got %v", err)
	}
}

func TestSendTelegramBlocksSSRFAndHTTP(t *testing.T) {
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`{"ok":true}`))
	}))
	defer srv.Close()

	// Direct loopback TLS server URL must be blocked by netguard SSRF rules.
	err := sendTelegram(context.Background(), map[string]any{
		"bot_token": "123456:ABC_XYZ",
		"chat_id":   "123456",
		"api_base":  srv.URL,
	}, "标题", "正文")
	if err == nil || !errors.Is(err, netguard.ErrBlocked) {
		t.Fatalf("expected SSRF ErrBlocked for loopback api_base, got %v", err)
	}

	// Plain HTTP api_base must be rejected.
	err = sendTelegram(context.Background(), map[string]any{
		"bot_token": "123456:ABC_XYZ",
		"chat_id":   "123456",
		"api_base":  "http://api.telegram.org",
	}, "标题", "正文")
	if err == nil || !strings.Contains(err.Error(), "HTTPS") {
		t.Fatalf("expected HTTPS error, got %v", err)
	}
}
