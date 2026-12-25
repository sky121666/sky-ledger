package main

import (
	"compress/gzip"
	"context"
	"encoding/base64"
	"image/png"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"sky-ledger/internal/modules/ai"
	"sky-ledger/internal/platform/config"
	"sky-ledger/internal/platform/db"
)

type transport func(*http.Request) (*http.Response, error)

func (t transport) RoundTrip(r *http.Request) (*http.Response, error) { return t(r) }

func stubPublicDNS(t *testing.T) {
	t.Helper()
	restore := ai.SetLookupIPAddrForTest(func(ctx context.Context, host string) ([]net.IPAddr, error) {
		if host == "example.invalid" {
			return []net.IPAddr{{IP: net.ParseIP("93.184.216.34")}}, nil
		}
		return net.DefaultResolver.LookupIPAddr(ctx, host)
	})
	t.Cleanup(restore)
}

func TestAITransport(t *testing.T) {
	stubPublicDNS(t)
	f := setup(t)
	key := "sk-provider-1234"
	r := f.create("/ai/providers", object{"name": "demo", "api_key": key, "model": "demo", "base_url": "https://example.invalid/v1", "is_default": true, "allow_data_upload": true})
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

func TestAIProviderModelDiscovery(t *testing.T) {
	stubPublicDNS(t)
	f := setup(t)
	key := "sk-discovery-1234"
	old := http.DefaultTransport
	defer func() { http.DefaultTransport = old }()
	http.DefaultTransport = transport(func(r *http.Request) (*http.Response, error) {
		eq(t, r.Method, http.MethodGet)
		eq(t, r.URL.Path, "/v1/models")
		eq(t, r.Header.Get("Authorization"), "Bearer "+key)
		body := `{"data":[{"id":"group/group","display_name":"文本组"},{"id":"group/group","name":"重复"},{"id":"","name":"空"},{"id":"qwen"}]}`
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body))}, nil
	})
	r := f.request("POST", "/ai/providers/discover", object{"base_url": "https://example.invalid/v1", "api_key": key}, 200, "")
	models := r["models"].([]any)
	eq(t, len(models), 2)
	eq(t, models[0].(object)["id"], "group/group")
	eq(t, models[0].(object)["name"], "文本组")
	if strings.Contains(JSON(r), key) {
		t.Fatal("model discovery exposed API key")
	}
}

func TestAIProviderModelDiscoveryAcceptsModelsEnvelope(t *testing.T) {
	stubPublicDNS(t)
	f := setup(t)
	old := http.DefaultTransport
	defer func() { http.DefaultTransport = old }()
	http.DefaultTransport = transport(func(*http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"models":[{"id":"qwen"}]}`))}, nil
	})
	r := f.request("POST", "/ai/providers/discover", object{"base_url": "https://example.invalid/v1"}, 200, "")
	eq(t, r["models"].([]any)[0].(object)["id"], "qwen")
}

func TestAIProviderModelDiscoveryCanRequestAllKinds(t *testing.T) {
	stubPublicDNS(t)
	f := setup(t)
	old := http.DefaultTransport
	defer func() { http.DefaultTransport = old }()
	http.DefaultTransport = transport(func(r *http.Request) (*http.Response, error) {
		eq(t, r.URL.Query().Get("kind"), "all")
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"data":[{"id":"image-model"}]}`))}, nil
	})
	r := f.request("POST", "/ai/providers/discover", object{"base_url": "https://example.invalid/v1", "kind": "all"}, 200, "")
	eq(t, r["models"].([]any)[0].(object)["id"], "image-model")
}

func TestAIProviderModelDiscoveryReusesStoredKey(t *testing.T) {
	stubPublicDNS(t)
	f := setup(t)
	key := "sk-stored-discovery-1234"
	f.create("/ai/providers", object{"name": "stored", "api_key": key, "model": "old", "base_url": "https://example.invalid/v1", "allow_private_ip": false})
	old := http.DefaultTransport
	defer func() { http.DefaultTransport = old }()
	http.DefaultTransport = transport(func(r *http.Request) (*http.Response, error) {
		eq(t, r.Header.Get("Authorization"), "Bearer "+key)
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"data":[{"id":"new-model"}]}`))}, nil
	})
	r := f.request("POST", "/ai/providers/discover", object{"provider_id": 1, "base_url": "https://example.invalid/v1", "allow_private_ip": false}, 200, "")
	eq(t, r["models"].([]any)[0].(object)["id"], "new-model")
}

func TestAIProviderModelDiscoveryBlocksPrivateURL(t *testing.T) {
	f := setup(t)
	called := false
	old := http.DefaultTransport
	defer func() { http.DefaultTransport = old }()
	http.DefaultTransport = transport(func(*http.Request) (*http.Response, error) {
		called = true
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"data":[]}`))}, nil
	})
	res := f.request("POST", "/ai/providers/discover", object{"base_url": "http://127.0.0.1:3425/v1", "allow_private_ip": false}, 400, "")
	if !strings.Contains(Str(res["error"].(object)["message"]), "被拦截") {
		t.Fatalf("expected private IP block diagnostic, got %v", res)
	}
	resHost := f.request("POST", "/ai/providers/discover", object{"base_url": "http://localhost:3425/v1", "allow_private_ip": false}, 400, "")
	if !strings.Contains(Str(resHost["error"].(object)["message"]), "被拦截") {
		t.Fatalf("expected localhost DNS block diagnostic, got %v", resHost)
	}
	if called {
		t.Fatal("model discovery reached a private URL without opt-in")
	}
}

func TestAIQuickEntryRequiresExplicitDefaultProvider(t *testing.T) {
	f := setup(t)
	f.create("/ai/providers", object{"name": "configured-but-not-default", "model": "demo", "base_url": "https://example.invalid/v1"})
	called := false
	old := http.DefaultTransport
	defer func() { http.DefaultTransport = old }()
	http.DefaultTransport = transport(func(r *http.Request) (*http.Response, error) {
		called = true
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{}`))}, nil
	})
	local := f.request("POST", "/ai/quick-entry", object{"text": "早餐12元"}, 200, "")
	eq(t, local["source"], "local")
	if called {
		t.Fatal("quick entry called a provider without is_default=true")
	}
}

func TestAIQuickEntryRequiresDataUploadAndPrivateNetworkOptIn(t *testing.T) {
	f := setup(t)
	f.create("/ai/providers", object{"name": "local-magpie", "model": "demo", "base_url": "http://127.0.0.1:3425/v1", "is_default": true, "allow_data_upload": true})
	called := false
	old := http.DefaultTransport
	defer func() { http.DefaultTransport = old }()
	http.DefaultTransport = transport(func(r *http.Request) (*http.Response, error) {
		called = true
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"choices":[{"message":{"content":"{\"type\":\"expense\",\"amount_cents\":1200,\"occurred_on\":\"2026-12-20\"}"}}]}`))}, nil
	})
	blocked := f.request("POST", "/ai/quick-entry", object{"text": "早餐12元"}, 200, "")
	eq(t, blocked["source"], "local")
	if called {
		t.Fatal("AI request reached a private address without opt-in")
	}
	f.request("PUT", "/ai/providers/1", object{"allow_private_ip": true}, 200, "")
	allowed := f.request("POST", "/ai/quick-entry", object{"text": "早餐12元"}, 200, "")
	eq(t, allowed["source"], "ai")
}

func TestAIQuickEntryRequiresExplicitDataUpload(t *testing.T) {
	f := setup(t)
	f.create("/ai/providers", object{"name": "external", "model": "demo", "base_url": "https://example.invalid/v1", "is_default": true})
	called := false
	old := http.DefaultTransport
	defer func() { http.DefaultTransport = old }()
	http.DefaultTransport = transport(func(r *http.Request) (*http.Response, error) {
		called = true
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{}`))}, nil
	})
	local := f.request("POST", "/ai/quick-entry", object{"text": "早餐12元"}, 200, "")
	eq(t, local["source"], "local")
	if called {
		t.Fatal("AI request sent data before explicit upload opt-in")
	}
}

func TestAICategoryClassificationWhitelist(t *testing.T) {
	stubPublicDNS(t)
	f := setup(t)
	items := []object{{"row_key": "wx-1", "text": "瑞幸咖啡 美式"}, {"row_key": "wx-2", "text": "未知商户"}}
	withoutProvider := f.request("POST", "/ai/classify-categories", object{"type": "expense", "items": items}, 200, "")
	eq(t, withoutProvider["available"], false)
	eq(t, len(withoutProvider["suggestions"].([]any)), 0)
	f.create("/ai/providers", object{"name": "classifier-no-consent", "model": "classifier", "base_url": "https://example.invalid", "is_default": true})
	withoutConsent := f.request("POST", "/ai/classify-categories", object{"type": "expense", "items": items}, 200, "")
	eq(t, withoutConsent["available"], false)
	eq(t, withoutConsent["message"], "请先允许将账单文本发送给默认 AI 服务商")
	f.request("DELETE", "/ai/providers/1", nil, 200, "")
	f.create("/ai/providers", object{"name": "classifier", "model": "classifier", "api_key": "classify-key", "base_url": "https://example.invalid", "is_default": true, "allow_data_upload": true})
	old := http.DefaultTransport
	defer func() { http.DefaultTransport = old }()
	http.DefaultTransport = transport(func(r *http.Request) (*http.Response, error) {
		body, _ := io.ReadAll(r.Body)
		if !strings.Contains(string(body), "餐饮") {
			t.Fatalf("category whitelist missing from prompt: %s", body)
		}
		prompt := string(body)
		if strings.Contains(prompt, "wx-1") || strings.Contains(prompt, "wx-2") ||
			!strings.Contains(prompt, "row-1") || !strings.Contains(prompt, "row-2") ||
			!strings.Contains(prompt, "瑞幸咖啡 美式") {
			t.Fatal("expected anonymized row keys with merchant descriptions")
		}
		content := JSON([]object{
			{"row_key": "row-1", "category_id": 1, "confidence": 0.91},
			{"row_key": "row-2", "category_id": 999999, "confidence": 0.99},
			{"row_key": "outside", "category_id": 1, "confidence": 0.99},
		})
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(JSON(object{"choices": []object{{"message": object{"content": content}}}})))}, nil
	})
	result := f.request("POST", "/ai/classify-categories", object{"type": "expense", "items": items}, 200, "")
	eq(t, result["available"], true)
	suggestions := result["suggestions"].([]any)
	eq(t, len(suggestions), 1)
	eq(t, suggestions[0].(object)["row_key"], "wx-1")
	eq(t, suggestions[0].(object)["category_id"], 1)
	eq(t, suggestions[0].(object)["category_name"], "餐饮")
	eq(t, suggestions[0].(object)["confidence"], 0.91)
	http.DefaultTransport = transport(func(*http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: 503, Body: io.NopCloser(strings.NewReader(`{}`))}, nil
	})
	failed := f.request("POST", "/ai/classify-categories", object{"type": "expense", "items": items}, 200, "")
	eq(t, failed["available"], false)
	eq(t, len(failed["suggestions"].([]any)), 0)
	if msg, _ := failed["message"].(string); msg == "" {
		t.Fatal("expected non-empty error message on upstream failure")
	}
	http.DefaultTransport = transport(func(*http.Request) (*http.Response, error) {
		content := "<think>[{\"row_key\":\"row-1\",\"category_id\":999}]</think>\n分类结果：\n```json\n[{\"row_key\":\"row-1\",\"category_id\":1,\"confidence\":0.95}]\n```\n完成"
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(JSON(object{"choices": []object{{"message": object{"content": content}}}})))}, nil
	})
	wrapped := f.request("POST", "/ai/classify-categories", object{"type": "expense", "items": items}, 200, "")
	eq(t, wrapped["available"], true)
	eq(t, len(wrapped["suggestions"].([]any)), 1)
	eq(t, wrapped["suggestions"].([]any)[0].(object)["category_id"], 1)
	f.request("POST", "/ai/classify-categories", object{"type": "transfer", "items": items}, 400, "")
}

func TestAIQuickEntryThinkingAndCategoryWhitelist(t *testing.T) {
	stubPublicDNS(t)
	f := setup(t)
	cats := rows(f.get("/categories?type=expense"))
	if len(cats) < 2 {
		t.Fatalf("expected seeded expense categories, got %d", len(cats))
	}
	picked := cats[1].(object)
	pickedID := picked["id"]
	pickedName := picked["name"].(string)

	f.create("/ai/providers", object{"name": "magpie", "api_key": "sk-quick-secret-9999", "model": "group/group", "base_url": "https://example.invalid/v1", "is_default": true, "allow_data_upload": true})
	old := http.DefaultTransport
	defer func() { http.DefaultTransport = old }()

	http.DefaultTransport = transport(func(r *http.Request) (*http.Response, error) {
		body, _ := io.ReadAll(r.Body)
		if !strings.Contains(string(body), pickedName) {
			t.Fatalf("quick entry prompt missing category whitelist: %s", body)
		}
		content := "<think>{\"type\":\"income\",\"amount_cents\":1}</think>\n结果如下：\n```json\n" + JSON(object{
			"type":         "expense",
			"amount_cents": 1690,
			"occurred_on":  "2026-12-21",
			"remark":       "瑞幸生椰拿铁",
			"category_id":  pickedID,
		}) + "\n```\n请核对"
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(JSON(object{"choices": []object{{"message": object{"content": content}}}})))}, nil
	})
	res := f.request("POST", "/ai/quick-entry", object{"text": "今天下单16.9元"}, 200, "")
	eq(t, res["source"], "ai")
	draft := res["draft"].(object)
	eq(t, draft["amount_cents"], 1690)
	eq(t, draft["suggested_category_id"], pickedID)
	eq(t, draft["suggested_category_name"], pickedName)

	http.DefaultTransport = transport(func(*http.Request) (*http.Response, error) {
		content := JSON(object{
			"type":         "expense",
			"amount_cents": 1800,
			"occurred_on":  "2026-12-21",
			"remark":       "测试商户",
			"category_id":  999999,
		})
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(JSON(object{"choices": []object{{"message": object{"content": content}}}})))}, nil
	})
	badCat := f.request("POST", "/ai/quick-entry", object{"text": "测试商户18元"}, 200, "")
	eq(t, badCat["source"], "ai")
	badDraft := badCat["draft"].(object)
	eq(t, badDraft["amount_cents"], 1800)
	eq(t, badDraft["suggested_category_id"], nil)
}

func TestAIProviderTestDiagnostics(t *testing.T) {
	f := setup(t)
	key := "sk-probe-secret-4321"
	f.create("/ai/providers", object{"name": "priv", "api_key": key, "model": "group/group", "base_url": "http://127.0.0.1:3425/v1", "allow_private_ip": false})
	old := http.DefaultTransport
	defer func() { http.DefaultTransport = old }()

	http.DefaultTransport = transport(func(*http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{}`))}, nil
	})
	blocked := f.request("POST", "/ai/providers/1/test", nil, 200, "")
	eq(t, blocked["ok"], false)
	if !strings.Contains(blocked["message"].(string), "被拦截") {
		t.Fatalf("expected private IP block message, got %v", blocked["message"])
	}

	f.request("PUT", "/ai/providers/1", object{"allow_private_ip": true}, 200, "")
	http.DefaultTransport = transport(func(*http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: 401, Body: io.NopCloser(strings.NewReader(`{"error":"bad ` + key + `"}`))}, nil
	})
	unauth := f.request("POST", "/ai/providers/1/test", nil, 200, "")
	eq(t, unauth["ok"], false)
	eq(t, unauth["message"], "服务商密钥无效")
	if strings.Contains(JSON(unauth), key) {
		t.Fatal("probe diagnostic leaked API key")
	}
}

func TestCors(t *testing.T) {
	f := setup(t)
	for origin, status := range map[string]int{
		"http://localhost:6173":             204,
		"http://localhost":                  204,
		"https://localhost":                 204,
		"mygo://localhost":                  204,
		"http://mygo.localhost":             204,
		"https://mygo.localhost":            204,
		"tauri://localhost":                 204,
		"http://tauri.localhost":            204,
		"https://tauri.localhost":           204,
		"capacitor://localhost":             204,
		"http://localhost:1234.example.com": 403,
		"https://localhost.evil.com":        403,
	} {
		req := httptest.NewRequest("OPTIONS", "/api/v1/transactions", nil)
		req.Header.Set("Origin", origin)
		w := httptest.NewRecorder()
		f.r.ServeHTTP(w, req)
		eq(t, w.Code, status)
		if status == 204 {
			eq(t, w.Header().Get("Access-Control-Allow-Credentials"), "true")
			if !strings.Contains(w.Header().Get("Access-Control-Allow-Headers"), "If-Unmodified-Since") {
				t.Fatalf("missing If-Unmodified-Since in Allow-Headers: %q", w.Header().Get("Access-Control-Allow-Headers"))
			}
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
		{"POST", "/ai/quick-entry", `{"text":"早餐12元","image_base64":"` + base64.StdEncoding.EncodeToString(makeValidPNG(t, 450, 450, png.NoCompression)) + `"}`, 200},
		{"POST", "/ai/quick-entry", strings.Repeat(" ", 8<<20+1), 413},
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

func TestPreferencesInventoryStyleAndWidgetsTransfer(t *testing.T) {
	f := setup(t)
	p := f.get("/auth/preferences")
	eq(t, p["inventory_card_style"], "ambient")
	eq(t, p["inventory_bg_opacity"], 20)
	eq(t, p["pinned_tools"], []any{"ask", "cards", "bank", "report"})
	eq(t, p["ai_enabled"], true)
	eq(t, p["ai_auto_classify"], false)
	eq(t, p["ai_auto_create_category"], false)
	eq(t, p["ai_auto_create_rules"], false)

	p["ai_enabled"] = false
	p["ai_auto_classify"] = true
	p["ai_auto_create_category"] = true
	p["ai_auto_create_rules"] = true
	p["inventory_card_style"] = "cover"
	p["inventory_bg_opacity"] = 28
	updated := f.request("PUT", "/auth/preferences", p, 200, "")
	eq(t, updated["inventory_card_style"], "cover")
	eq(t, updated["ai_enabled"], false)
	eq(t, updated["ai_auto_classify"], true)
	eq(t, updated["ai_auto_create_category"], true)
	eq(t, updated["ai_auto_create_rules"], true)

	bad := f.get("/auth/preferences")
	bad["inventory_card_style"] = "invalid"
	f.request("PUT", "/auth/preferences", bad, 400, "")
	bad["inventory_card_style"] = "ambient"
	bad["inventory_bg_opacity"] = 99
	f.request("PUT", "/auth/preferences", bad, 400, "")

	bad = f.get("/auth/preferences")
	bad["pinned_tools"] = []string{"nonexistent"}
	f.request("PUT", "/auth/preferences", bad, 400, "")
	bad["pinned_tools"] = []string{"ask", "ask"}
	f.request("PUT", "/auth/preferences", bad, 400, "")
	bad["pinned_tools"] = []string{"ask", "bank", "report", "templates", "recurring", "shopping", "cards", "liabilities", "sharing"}
	f.request("PUT", "/auth/preferences", bad, 400, "")

	pin := f.get("/auth/preferences")
	pin["pinned_tools"] = []string{}
	eq(t, f.request("PUT", "/auth/preferences", pin, 200, "")["pinned_tools"], []any{})
	eq(t, f.get("/auth/preferences")["pinned_tools"], []any{})
	eight := []string{"ask", "bank", "report", "templates", "recurring", "shopping", "cards", "liabilities"}
	pin["pinned_tools"] = eight
	eq(t, f.request("PUT", "/auth/preferences", pin, 200, "")["pinned_tools"], []any{"ask", "bank", "report", "templates", "recurring", "shopping", "cards", "liabilities"})
	pin["pinned_tools"] = []string{"catalog", "webhooks", "notifications"}
	eq(t, f.request("PUT", "/auth/preferences", pin, 200, "")["pinned_tools"], []any{"catalog", "webhooks", "notifications"})

	pin["accent"] = "#2563eb"
	eq(t, f.request("PUT", "/auth/preferences", pin, 200, "")["accent"], "#2563eb")
	eq(t, f.get("/auth/preferences")["accent"], "#2563eb")
	for _, invalidAccent := range []string{"#123", "#GGGGGG", "#2563EB", "blue"} {
		pin["accent"] = invalidAccent
		f.request("PUT", "/auth/preferences", pin, 400, "")
	}

	good := f.get("/auth/preferences")
	good["brand_icon"] = "wallet"
	good["rail_collapsed"] = true
	saved := f.request("PUT", "/auth/preferences", good, 200, "")
	eq(t, saved["brand_icon"], "wallet")
	eq(t, saved["rail_collapsed"], true)

	pngURL := "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
	good["brand_icon"] = pngURL
	eq(t, f.request("PUT", "/auth/preferences", good, 200, "")["brand_icon"], pngURL)

	good["brand_icon"] = "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4="
	f.request("PUT", "/auth/preferences", good, 400, "")
	good["brand_icon"] = "INVALID_UPPER"
	f.request("PUT", "/auth/preferences", good, 400, "")

	a1 := f.create("/accounts", object{"name": "储蓄卡", "type": "bank", "initial_balance_cents": 50000})
	a2 := f.create("/accounts", object{"name": "现金", "type": "cash", "initial_balance_cents": 0})
	f.create("/transactions", object{"type": "transfer", "amount_cents": 1000, "account_id": a1["id"], "to_account_id": a2["id"], "occurred_on": "2026-12-20"})
	recent := f.get("/widgets/bundle?month=2026-12")["recent_transactions"].([]any)
	eq(t, recent[0].(object)["to_account_name"], "现金")
}

func TestInventoryImageLifecycleAndBackup(t *testing.T) {
	f := setup(t)
	item := f.create("/inventory/items", object{"name": "蒙脱石散", "unit": "盒", "is_medicine": true})
	id := item["id"]
	// 1x1 valid PNG
	pngData := "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
	updated := f.request("PUT", "/inventory/items/"+JSON(id)+"/image", object{"image_base64": "data:image/png;base64," + pngData, "mime_type": "image/png"}, 200, "")
	imgURL := Str(updated["image_url"])
	if !strings.HasPrefix(imgURL, "/api/v1/inventory/items/") || !strings.Contains(imgURL, "?v=") {
		t.Fatalf("unexpected image_url: %q", imgURL)
	}

	req := httptest.NewRequest("GET", imgURL, nil)
	req.Header.Set("Authorization", "Bearer "+f.token)
	w := httptest.NewRecorder()
	f.r.ServeHTTP(w, req)
	eq(t, w.Code, 200)
	eq(t, w.Header().Get("Content-Type"), "image/png")
	eq(t, w.Header().Get("X-Content-Type-Options"), "nosniff")
	eq(t, w.Header().Get("Cache-Control"), "private, no-store")
	etag := w.Header().Get("ETag")
	if etag == "" {
		t.Fatal("missing ETag")
	}

	req304 := httptest.NewRequest("GET", imgURL, nil)
	req304.Header.Set("Authorization", "Bearer "+f.token)
	req304.Header.Set("If-None-Match", etag)
	w304 := httptest.NewRecorder()
	f.r.ServeHTTP(w304, req304)
	eq(t, w304.Code, 304)
	eq(t, w304.Header().Get("Cache-Control"), "private, no-store")
	eq(t, w304.Header().Get("ETag"), etag)
	eq(t, w304.Body.Len(), 0)

	// Reject non-image SVG payload
	svgB64 := "PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciPjwvc3ZnPg=="
	f.request("PUT", "/inventory/items/"+JSON(id)+"/image", object{"image_base64": svgB64}, 400, "")

	// Reject oversized payload (> 256 KB raw)
	big := strings.Repeat("AAAA", (260<<10)/3)
	f.request("PUT", "/inventory/items/"+JSON(id)+"/image", object{"image_base64": big}, 400, "")

	// Backup round-trip keeps image intact
	snap := f.get("/backup/export")
	f.request("POST", "/backup/clear-data", object{}, 200, "")
	f.request("POST", "/backup/restore", snap, 200, "")
	restored := f.get("/inventory")["items"].([]any)[0].(object)
	eq(t, restored["image_url"], imgURL)

	// Delete image clears image_url and serves 404
	cleared := f.request("DELETE", "/inventory/items/"+JSON(id)+"/image", nil, 200, "")
	eq(t, cleared["image_url"], "")
	req404 := httptest.NewRequest("GET", imgURL, nil)
	req404.Header.Set("Authorization", "Bearer "+f.token)
	w404 := httptest.NewRecorder()
	f.r.ServeHTTP(w404, req404)
	eq(t, w404.Code, 404)
}

func TestPanicRecoveryReturnsJSON500(t *testing.T) {
	d, err := db.Open(t.TempDir() + "/panic.db")
	if err != nil {
		t.Fatal(err)
	}
	defer d.Close()
	cfg := config.Load()
	cfg.Mode = "test"
	r, stop := setupRouter(d, cfg)
	defer stop()
	r.GET("/api/v1/_panic", func(*gin.Context) {
		panic("unexpected failure Bearer secret-token-value")
	})

	req := httptest.NewRequest(http.MethodGet, "/api/v1/_panic", nil)
	req.Header.Set("Accept-Encoding", "gzip")
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)
	eq(t, w.Code, 500)
	body := Decode(w.Body.String())
	errObj := body["error"].(object)
	eq(t, errObj["code"], "500")
	if strings.Contains(w.Body.String(), "secret-token-value") {
		t.Fatalf("response leaked panic secret: %s", w.Body.String())
	}
}
