package main

import (
	"io"
	"net/http"
	"net/http/httptest"
	. "personal-ledger/internal/platform/httpx"
	"strings"
	"testing"
)

type transport func(*http.Request) (*http.Response, error)

func (t transport) RoundTrip(r *http.Request) (*http.Response, error) { return t(r) }
func TestAITransport(t *testing.T) {
	f := setup(t)
	key := "sk-provider-1234"
	r := f.create("/ai/providers", M{"name": "demo", "api_key": key, "model": "demo", "base_url": "https://example.invalid/v1"})
	if strings.Contains(JSON(r), key) {
		t.Fatal("exposed key")
	}
	eq(t, r["api_key_preview"], "sk-***1234")
	f.request("PUT", "/ai/providers/1", M{"api_key": "", "name": "renamed"}, 200, "")
	old := http.DefaultTransport
	defer func() { http.DefaultTransport = old }()
	status := 200
	http.DefaultTransport = transport(func(r *http.Request) (*http.Response, error) {
		eq(t, r.URL.Path, "/v1/chat/completions")
		eq(t, r.Header.Get("Authorization"), "Bearer "+key)
		s := JSON(M{"choices": []M{{"message": M{"content": JSON(M{"type": "income", "amount_cents": 500, "occurred_on": "2026-01-01"})}}}})
		return &http.Response{StatusCode: status, Body: io.NopCloser(strings.NewReader(s))}, nil
	})
	eq(t, f.request("POST", "/ai/providers/1/test", nil, 200, "")["ok"], true)
	body := M{"text": "昨天买2杯咖啡共25.60元"}
	eq(t, f.request("POST", "/ai/quick-entry", body, 200, "")["source"], "ai")
	status = 503
	r = f.request("POST", "/ai/quick-entry", body, 200, "")
	eq(t, r["source"], "local")
	eq(t, r["draft"].(M)["amount_cents"], 2560)
}
func TestCors(t *testing.T) {
	f := setup(t)
	for origin, status := range map[string]int{"http://localhost:6173": 204, "tauri://localhost": 204, "http://localhost:1234.example.com": 403} {
		req := httptest.NewRequest("OPTIONS", "/api/v1/transactions", nil)
		req.Header.Set("Origin", origin)
		w := httptest.NewRecorder()
		f.r.ServeHTTP(w, req)
		eq(t, w.Code, status)
		if status == 204 {
			eq(t, w.Header().Get("Access-Control-Allow-Credentials"), "true")
		}
	}
}
func TestCSV(t *testing.T) {
	f := setup(t)
	f.account("cash", 0)
	b := M{"csv_content": "type,amount_cents,occurred_on,remark\nincome,100,2026-01-01,工资\nexpense,1.23,2026-01-02,非法\nexpense,50,2026-01-02,午餐", "default_account_id": 1}
	r := f.request("POST", "/transactions/import/csv", b, 200, "")
	eq(t, r["imported"], 2)
	eq(t, r["skipped"], 1)
	eq(t, f.get("/net-worth")["net_assets_cents"], 50)
}
