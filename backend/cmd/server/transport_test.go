package main

import (
	"compress/gzip"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"sky-ledger/internal/platform/config"
	"sky-ledger/internal/platform/db"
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

func TestCompressionAndStaticCaching(t *testing.T) {
	webDir := t.TempDir()
	assetsDir := filepath.Join(webDir, "assets")
	if err := os.MkdirAll(assetsDir, 0o755); err != nil {
		t.Fatal(err)
	}
	htmlBody := "<!doctype html><html><head><title>sky</title></head><body>ok</body></html>"
	jsBody := "console.log('" + strings.Repeat("sky-ledger-", 200) + "')"
	if err := os.WriteFile(filepath.Join(webDir, "index.html"), []byte(htmlBody), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(assetsDir, "app-hash.js"), []byte(jsBody), 0o644); err != nil {
		t.Fatal(err)
	}
	d, err := db.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = d.Close() })
	r := router(d, config.Config{Port: "0", Path: ":memory:", Web: webDir, Mode: "test", Secret: "test-secret", Origins: []string{}})

	gunzip := func(b io.Reader) string {
		zr, err := gzip.NewReader(b)
		if err != nil {
			t.Fatal(err)
		}
		defer zr.Close()
		out, err := io.ReadAll(zr)
		if err != nil {
			t.Fatal(err)
		}
		return string(out)
	}

	// API gzip check
	req := httptest.NewRequest("GET", "/api/v1/health", nil)
	req.Header.Set("Accept-Encoding", "gzip")
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)
	eq(t, w.Code, 200)
	eq(t, w.Header().Get("Content-Encoding"), "gzip")
	eq(t, Decode(gunzip(w.Body))["status"], "ok")

	// Hashed asset immutable + gzip check
	req = httptest.NewRequest("GET", "/assets/app-hash.js", nil)
	req.Header.Set("Accept-Encoding", "gzip")
	w = httptest.NewRecorder()
	r.ServeHTTP(w, req)
	eq(t, w.Code, 200)
	eq(t, w.Header().Get("Cache-Control"), "public, max-age=31536000, immutable")
	eq(t, w.Header().Get("Content-Encoding"), "gzip")
	eq(t, gunzip(w.Body), jsBody)

	// HTML no-cache + 304 check
	req = httptest.NewRequest("GET", "/", nil)
	req.Header.Set("Accept-Encoding", "gzip")
	w = httptest.NewRecorder()
	r.ServeHTTP(w, req)
	eq(t, w.Code, 200)
	eq(t, w.Header().Get("Cache-Control"), "no-cache")
	lm := w.Header().Get("Last-Modified")
	if lm == "" {
		t.Fatal("missing Last-Modified")
	}
	eq(t, gunzip(w.Body), htmlBody)

	req = httptest.NewRequest("GET", "/", nil)
	req.Header.Set("Accept-Encoding", "gzip")
	req.Header.Set("If-Modified-Since", lm)
	w = httptest.NewRecorder()
	r.ServeHTTP(w, req)
	eq(t, w.Code, 304)
	eq(t, w.Header().Get("Content-Encoding"), "")
	eq(t, w.Body.Len(), 0)

	// HEAD static asset check
	req = httptest.NewRequest(http.MethodHead, "/assets/app-hash.js", nil)
	w = httptest.NewRecorder()
	r.ServeHTTP(w, req)
	eq(t, w.Code, 200)
	eq(t, w.Header().Get("Cache-Control"), "public, max-age=31536000, immutable")
	eq(t, w.Body.Len(), 0)
}

func TestLedgerSearchMatchesCategoryAndAccount(t *testing.T) {
	f := setup(t)
	acc := f.create("/accounts", object{"name": "招行卡", "type": "bank", "initial_balance_cents": 10000})
	cat := f.create("/categories", object{"name": "测试餐饮", "type": "expense", "icon": "utensils"})
	f.create("/transactions", object{"type": "expense", "amount_cents": 2500, "account_id": acc["id"], "category_id": cat["id"], "occurred_on": "2026-01-10", "remark": ""})
	eq(t, len(rows(f.get("/transactions?q=测试餐饮"))), 1)
	eq(t, len(rows(f.get("/transactions?q=招行卡"))), 1)
	eq(t, len(rows(f.get("/transactions?q=不存在关键词"))), 0)
}

func TestUnifiedNetWorthIncludesOpenLendings(t *testing.T) {
	f := setup(t)
	f.account("cash", 1000)
	f.create("/liabilities/lendings", object{"direction": "lent", "counterparty": "B", "principal_cents": 500})
	expected := f.get("/net-worth")["net_assets_cents"]
	eq(t, expected, 1500)
	eq(t, f.get("/accounts")["net_worth"].(object)["net_assets_cents"], expected)
	eq(t, f.get("/widgets/bundle")["net_worth"].(object)["net_assets_cents"], expected)
}
