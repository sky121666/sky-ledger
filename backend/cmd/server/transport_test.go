package main

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

type transport func(*http.Request) (*http.Response, error)

func (t transport) RoundTrip(r *http.Request) (*http.Response, error) { return t(r) }
func TestAITransport(t *testing.T) {
	f := setup(t)
	key := "sk-provider-1234"
	r := f.create("/ai/providers", object{"name": "demo", "api_key": key, "model": "demo", "base_url": "https://example.invalid/v1"})
	if strings.Contains(JSON(r), key) {
		t.Fatal("exposed key")
	}
	eq(t, r["api_key_preview"], "sk-***1234")
	f.request("PUT", "/ai/providers/1", object{"api_key": "", "name": "renamed"}, 200, "")
	old := http.DefaultTransport
	defer func() { http.DefaultTransport = old }()
	status := 200
	http.DefaultTransport = transport(func(r *http.Request) (*http.Response, error) {
		eq(t, r.URL.Path, "/v1/chat/completions")
		eq(t, r.Header.Get("Authorization"), "Bearer "+key)
		s := JSON(object{"choices": []object{{"message": object{"content": JSON(object{"type": "income", "amount_cents": 500, "occurred_on": "2026-01-01"})}}}})
		return &http.Response{StatusCode: status, Body: io.NopCloser(strings.NewReader(s))}, nil
	})
	eq(t, f.request("POST", "/ai/providers/1/test", nil, 200, "")["ok"], true)
	body := object{"text": "昨天买2杯咖啡共25.60元"}
	eq(t, f.request("POST", "/ai/quick-entry", body, 200, "")["source"], "ai")
	status = 503
	r = f.request("POST", "/ai/quick-entry", body, 200, "")
	eq(t, r["source"], "local")
	eq(t, r["draft"].(object)["amount_cents"], 2560)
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
	b := object{"csv_content": "type,amount_cents,occurred_on,remark\nincome,100,2026-01-01,工资\nexpense,1.23,2026-01-02,非法\nexpense,50,2026-01-02,午餐", "default_account_id": 1}
	r := f.request("POST", "/transactions/import/csv", b, 200, "")
	eq(t, r["imported"], 2)
	eq(t, r["skipped"], 1)
	eq(t, f.get("/net-worth")["net_assets_cents"], 50)
}

func TestInvalidRequestsReturnErrors(t *testing.T) {
	f := setup(t)
	f.account("cash", 0)
	for _, tc := range []struct {
		method, path, raw string
		status            int
	}{
		{"POST", "/transactions", `{"amount_cents":1.5}`, 400},
		{"POST", "/transactions", `{"account_id":"1"}`, 400},
		{"POST", "/transactions", `{"unknown":1}`, 400},
		{"POST", "/transactions", `{}{}`, 400},
		{"POST", "/transactions", "null", 400},
		{"PUT", "/accounts/1", `{"credit_limit_cents":1e3}`, 400},
		{"POST", "/inventory/items", `{"name":"X","initial_batch":null}`, 400},
		{"GET", "/accounts/logs?page_size=0", "", 400},
		{"GET", "/transactions?month=2024-13", "", 400},
		{"DELETE", "/accounts/nan", "", 400},
		{"POST", "/transactions", strings.Repeat(" ", 1<<20+1), 413},
		{"POST", "/ai/quick-entry", `{"text":"早餐12元","image_base64":"` + strings.Repeat("x", 1<<20) + `"}`, 200},
	} {
		req := httptest.NewRequest(tc.method, "/api/v1"+tc.path, strings.NewReader(tc.raw))
		req.Header.Set("Authorization", "Bearer "+f.token)
		w := httptest.NewRecorder()
		f.r.ServeHTTP(w, req)
		eq(t, w.Code, tc.status)
		if tc.status != 200 {
			m, ok := Decode(w.Body.String())["error"].(object)
			if !ok || Str(m["code"]) == "" || Str(m["message"]) == "" {
				t.Fatal(w.Body.String())
			}
		}
	}
	eq(t, len(rows(f.get("/inventory"))), 0)
}
