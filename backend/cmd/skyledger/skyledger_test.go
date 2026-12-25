package main

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
)

type recordedReq struct {
	Method         string
	Path           string
	Query          string
	Authorization  string
	BookID         string
	IdempotencyKey string
	Body           string
}

func newMockServer(t *testing.T) (*httptest.Server, *[]recordedReq, *sync.Mutex) {
	t.Helper()
	var (
		mu   sync.Mutex
		reqs []recordedReq
	)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		bodyBytes, _ := io.ReadAll(r.Body)
		mu.Lock()
		reqs = append(reqs, recordedReq{
			Method:         r.Method,
			Path:           r.URL.Path,
			Query:          r.URL.RawQuery,
			Authorization:  r.Header.Get("Authorization"),
			BookID:         r.Header.Get(bookHeader),
			IdempotencyKey: r.Header.Get("Idempotency-Key"),
			Body:           string(bodyBytes),
		})
		mu.Unlock()

		w.Header().Set("Content-Type", "application/json")
		switch {
		case r.Method == http.MethodPost && r.URL.Path == "/api/v1/auth/login":
			_, _ = w.Write([]byte(`{"token":"tok_abc123","user":{"id":1,"username":"sky","display_name":"Sky"}}`))
		case r.Method == http.MethodGet && r.URL.Path == "/api/v1/auth/status":
			_, _ = w.Write([]byte(`{"initialized":true,"authenticated":true,"user":{"id":1,"username":"sky"}}`))
		case r.Method == http.MethodGet && r.URL.Path == "/api/v1/widgets/bundle":
			_, _ = w.Write([]byte(`{"month":"2026-12","month_expense_cents":703200,"month_income_cents":2052850}`))
		case r.Method == http.MethodGet && r.URL.Path == "/api/v1/accounts":
			_, _ = w.Write([]byte(`{"items":[{"id":1,"name":"现金","type":"cash","balance_cents":50000}],"net_worth":{"net_assets_cents":50000}}`))
		case r.Method == http.MethodGet && r.URL.Path == "/api/v1/categories":
			_, _ = w.Write([]byte(`{"items":[{"id":1,"name":"餐饮","type":"expense"}]}`))
		case r.Method == http.MethodGet && r.URL.Path == "/api/v1/budgets":
			_, _ = w.Write([]byte(`{"month":"2026-12","monthly":{"limit_cents":1000000,"spent_cents":703200}}`))
		case r.Method == http.MethodGet && r.URL.Path == "/api/v1/books":
			_, _ = w.Write([]byte(`{"items":[{"id":"main","name":"主账本","kind":"personal","role":"owner"}],"current_id":"main"}`))
		case r.Method == http.MethodGet && r.URL.Path == "/api/v1/transactions":
			_, _ = w.Write([]byte(`{"items":[{"id":10,"type":"expense","amount_cents":3500,"remark":"coffee"}],"total":1}`))
		case r.Method == http.MethodPost && r.URL.Path == "/api/v1/transactions":
			w.WriteHeader(http.StatusCreated)
			_, _ = w.Write([]byte(`{"id":99,"type":"expense","amount_cents":3500,"account_id":1,"occurred_on":"2026-12-25","remark":"午饭"}`))
		case r.Method == http.MethodGet && strings.HasPrefix(r.URL.Path, "/api/v1/analytics/"):
			_, _ = w.Write([]byte(`{"period":"month","expense_cents":703200,"income_cents":2052850}`))
		case r.Method == http.MethodPost && r.URL.Path == "/api/v1/ai/quick-entry":
			_, _ = w.Write([]byte(`{"source":"local","draft":{"type":"expense","amount_cents":3500,"remark":"午饭"}}`))
		default:
			w.WriteHeader(http.StatusNotFound)
			_, _ = w.Write([]byte(`{"error":{"code":"not_found","message":"unknown endpoint"}}`))
		}
	}))
	t.Cleanup(srv.Close)
	return srv, &reqs, &mu
}

func makeEnv(m map[string]string) func(string) string {
	return func(k string) string { return m[k] }
}

func TestConfigPermissionsAndEnvOverride(t *testing.T) {
	dir := t.TempDir()
	cfgPath := filepath.Join(dir, "nested", "config.json")

	err := saveConfig(cfgPath, Config{
		URL:   "http://127.0.0.1:8080/",
		Token: "file-token",
		Book:  "book-from-file",
	})
	if err != nil {
		t.Fatalf("saveConfig failed: %v", err)
	}

	info, err := os.Stat(cfgPath)
	if err != nil {
		t.Fatalf("stat config: %v", err)
	}
	if perm := info.Mode().Perm(); perm != 0o600 {
		t.Fatalf("expected config perm 0600, got %#o", perm)
	}

	cfg, err := loadConfig(cfgPath, makeEnv(map[string]string{
		envURL:   "https://ledger.example.com/",
		envToken: "env-token",
		envBook:  "env-book",
	}))
	if err != nil {
		t.Fatalf("loadConfig failed: %v", err)
	}
	if cfg.URL != "https://ledger.example.com" || cfg.Token != "env-token" || cfg.Book != "env-book" {
		t.Fatalf("unexpected merged config: %+v", cfg)
	}
}

func TestCLIAuthLoginStatusAndHeaders(t *testing.T) {
	srv, reqs, mu := newMockServer(t)
	cfgPath := filepath.Join(t.TempDir(), "config.json")
	var stdout, stderr bytes.Buffer

	app := &App{
		Stdin:      strings.NewReader(""),
		Stdout:     &stdout,
		Stderr:     &stderr,
		ConfigPath: cfgPath,
		Getenv:     makeEnv(map[string]string{}),
		HTTPClient: srv.Client(),
	}

	if err := app.Run(context.Background(), []string{
		"auth", "login", "--url", srv.URL, "--username", "sky", "--password", "secret123", "--book", "family01",
	}); err != nil {
		t.Fatalf("auth login failed: %v", err)
	}

	var loginOut map[string]any
	if err := json.Unmarshal(stdout.Bytes(), &loginOut); err != nil {
		t.Fatalf("invalid login JSON: %v", err)
	}
	if loginOut["ok"] != true {
		t.Fatalf("expected ok=true, got %v", loginOut)
	}

	info, err := os.Stat(cfgPath)
	if err != nil || info.Mode().Perm() != 0o600 {
		t.Fatalf("expected saved config with 0600, err=%v mode=%v", err, info.Mode().Perm())
	}

	stdout.Reset()
	if err := app.Run(context.Background(), []string{"auth", "status"}); err != nil {
		t.Fatalf("auth status failed: %v", err)
	}

	mu.Lock()
	defer mu.Unlock()
	if len(*reqs) != 2 {
		t.Fatalf("expected 2 requests, got %d", len(*reqs))
	}
	if (*reqs)[0].Authorization != "" || (*reqs)[0].BookID != "" {
		t.Fatalf("login should not send auth/book headers: %+v", (*reqs)[0])
	}
	if (*reqs)[1].Authorization != "Bearer tok_abc123" {
		t.Fatalf("expected Bearer token on status, got %q", (*reqs)[1].Authorization)
	}
	if (*reqs)[1].BookID != "family01" {
		t.Fatalf("expected X-Book-ID=family01 on status, got %q", (*reqs)[1].BookID)
	}
}

func TestCLIReadCommands(t *testing.T) {
	srv, reqs, mu := newMockServer(t)
	env := makeEnv(map[string]string{
		envURL:   srv.URL,
		envToken: "tok_read",
		envBook:  "work_book",
	})

	cases := []struct {
		name     string
		args     []string
		wantPath string
		wantQ    string
		wantMeth string
	}{
		{"summary", []string{"summary", "--month", "2026-12"}, "/api/v1/widgets/bundle", "month=2026-12", http.MethodGet},
		{"accounts", []string{"accounts", "--include-archived"}, "/api/v1/accounts", "include_archived=true", http.MethodGet},
		{"categories", []string{"categories", "--type", "expense"}, "/api/v1/categories", "type=expense", http.MethodGet},
		{"budgets", []string{"budgets", "--month", "2026-12"}, "/api/v1/budgets", "month=2026-12", http.MethodGet},
		{"books", []string{"books"}, "/api/v1/books", "", http.MethodGet},
		{"tx list", []string{"tx", "list", "--from", "2026-12-01", "--to", "2026-12-31", "--q", "coffee", "--tag", "work", "--limit", "15"}, "/api/v1/transactions", "end=2026-12-31&page_size=15&q=coffee&start=2026-12-01&tag=work", http.MethodGet},
		{"analytics overview", []string{"analytics", "overview", "--month", "2026-12"}, "/api/v1/analytics/overview", "period=month&value=2026-12", http.MethodGet},
		{"analytics trend", []string{"analytics", "trend", "--year", "2026"}, "/api/v1/analytics/trend", "period=year&value=2026", http.MethodGet},
		{"analytics yearly", []string{"analytics", "yearly", "--year", "2026"}, "/api/v1/analytics/yearly", "year=2026", http.MethodGet},
		{"ai parse", []string{"ai", "parse", "午饭 35元"}, "/api/v1/ai/quick-entry", "", http.MethodPost},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			mu.Lock()
			*reqs = nil
			mu.Unlock()

			var stdout, stderr bytes.Buffer
			app := &App{
				Stdin:      strings.NewReader(""),
				Stdout:     &stdout,
				Stderr:     &stderr,
				ConfigPath: filepath.Join(t.TempDir(), "missing.json"),
				Getenv:     env,
				HTTPClient: srv.Client(),
			}
			if err := app.Run(context.Background(), tc.args); err != nil {
				t.Fatalf("run %v failed: %v", tc.args, err)
			}
			if !json.Valid(stdout.Bytes()) {
				t.Fatalf("stdout is not valid JSON: %s", stdout.String())
			}

			mu.Lock()
			defer mu.Unlock()
			if len(*reqs) != 1 {
				t.Fatalf("expected 1 request, got %d", len(*reqs))
			}
			got := (*reqs)[0]
			if got.Method != tc.wantMeth || got.Path != tc.wantPath || got.Query != tc.wantQ {
				t.Fatalf("got %s %s?%s, want %s %s?%s", got.Method, got.Path, got.Query, tc.wantMeth, tc.wantPath, tc.wantQ)
			}
			if got.Authorization != "Bearer tok_read" || got.BookID != "work_book" {
				t.Fatalf("missing auth/book headers: %+v", got)
			}
		})
	}
}

func TestCLITxAddDryRunAndConfirmGate(t *testing.T) {
	srv, reqs, mu := newMockServer(t)
	env := makeEnv(map[string]string{
		envURL:   srv.URL,
		envToken: "tok_write",
		envBook:  "main",
	})

	// 1. Default dry-run must NOT call the server.
	var dryOut bytes.Buffer
	app := &App{
		Stdout:     &dryOut,
		Stderr:     io.Discard,
		ConfigPath: filepath.Join(t.TempDir(), "missing.json"),
		Getenv:     env,
		HTTPClient: srv.Client(),
	}
	err := app.Run(context.Background(), []string{
		"tx", "add",
		"--type", "expense",
		"--amount-cents", "3500",
		"--account-id", "1",
		"--category-id", "2",
		"--note", "午饭",
		"--date", "2026-12-25",
	})
	if err != nil {
		t.Fatalf("dry-run failed: %v", err)
	}
	var preview struct {
		DryRun    bool       `json:"dry_run"`
		Confirmed bool       `json:"confirmed"`
		Payload   TxAddInput `json:"payload"`
	}
	if err := json.Unmarshal(dryOut.Bytes(), &preview); err != nil {
		t.Fatalf("decode dry-run output: %v", err)
	}
	if !preview.DryRun || preview.Confirmed || preview.Payload.AmountCents != 3500 || preview.Payload.Remark != "午饭" {
		t.Fatalf("unexpected dry-run preview: %+v", preview)
	}
	mu.Lock()
	if len(*reqs) != 0 {
		mu.Unlock()
		t.Fatalf("dry-run must not send HTTP requests, got %d", len(*reqs))
	}
	mu.Unlock()

	// 2. Explicit --confirm must POST with Idempotency-Key.
	var confirmOut bytes.Buffer
	app.Stdout = &confirmOut
	err = app.Run(context.Background(), []string{
		"tx", "add",
		"--type", "expense",
		"--amount-cents", "3500",
		"--account-id", "1",
		"--category-id", "2",
		"--note", "午饭",
		"--date", "2026-12-25",
		"--confirm",
	})
	if err != nil {
		t.Fatalf("confirm tx add failed: %v", err)
	}
	var confirmed struct {
		DryRun         bool   `json:"dry_run"`
		Confirmed      bool   `json:"confirmed"`
		IdempotencyKey string `json:"idempotency_key"`
	}
	if err := json.Unmarshal(confirmOut.Bytes(), &confirmed); err != nil {
		t.Fatalf("decode confirm output: %v", err)
	}
	if confirmed.DryRun || !confirmed.Confirmed || !strings.HasPrefix(confirmed.IdempotencyKey, "skyledger-") {
		t.Fatalf("unexpected confirm output: %+v", confirmed)
	}

	mu.Lock()
	defer mu.Unlock()
	if len(*reqs) != 1 {
		t.Fatalf("expected 1 POST request, got %d", len(*reqs))
	}
	if (*reqs)[0].Method != http.MethodPost || (*reqs)[0].Path != "/api/v1/transactions" {
		t.Fatalf("unexpected write request: %+v", (*reqs)[0])
	}
	if (*reqs)[0].IdempotencyKey != confirmed.IdempotencyKey {
		t.Fatalf("idempotency key mismatch: header=%q output=%q", (*reqs)[0].IdempotencyKey, confirmed.IdempotencyKey)
	}
}

func TestMCPStdioProtocolAndTools(t *testing.T) {
	srv, reqs, mu := newMockServer(t)
	client := newClient(Config{
		URL:   srv.URL,
		Token: "tok_mcp",
		Book:  "mcp_book",
	}, srv.Client())

	lines := []string{
		`{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","clientInfo":{"name":"test","version":"1.0"}}}`,
		`{"jsonrpc":"2.0","method":"notifications/initialized"}`,
		`{"jsonrpc":"2.0","id":2,"method":"tools/list"}`,
		`{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"ledger_summary","arguments":{"month":"2026-12"}}}`,
		`{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"ledger_add_transaction","arguments":{"type":"expense","amount_cents":1200,"account_id":1,"note":"咖啡","date":"2026-12-25"}}}`,
		`{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"ledger_add_transaction","arguments":{"type":"expense","amount_cents":1200,"account_id":1,"note":"咖啡","date":"2026-12-25","confirm":true}}}`,
		`{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"ledger_wipe_all","arguments":{}}}`,
		`{"jsonrpc":"2.0","id":7,"method":"unknown/method"}`,
		`{not-valid-json`,
	}

	var out bytes.Buffer
	err := serveMCP(context.Background(), client, strings.NewReader(strings.Join(lines, "\n")+"\n"), &out)
	if err != nil {
		t.Fatalf("serveMCP failed: %v", err)
	}

	respLines := strings.Split(strings.TrimSpace(out.String()), "\n")
	// 9 input lines minus 1 notification = 8 responses.
	if len(respLines) != 8 {
		t.Fatalf("expected 8 JSON-RPC responses, got %d:\n%s", len(respLines), out.String())
	}

	var responses []struct {
		JSONRPC string          `json:"jsonrpc"`
		ID      json.RawMessage `json:"id"`
		Result  json.RawMessage `json:"result"`
		Error   *rpcError       `json:"error"`
	}
	for i, line := range respLines {
		var r struct {
			JSONRPC string          `json:"jsonrpc"`
			ID      json.RawMessage `json:"id"`
			Result  json.RawMessage `json:"result"`
			Error   *rpcError       `json:"error"`
		}
		if err := json.Unmarshal([]byte(line), &r); err != nil {
			t.Fatalf("response %d invalid JSON: %v", i, err)
		}
		responses = append(responses, r)
	}

	// id=1: initialize
	if responses[0].Error != nil || !strings.Contains(string(responses[0].Result), `"protocolVersion":"2024-11-05"`) {
		t.Fatalf("unexpected initialize response: %+v", responses[0])
	}

	// id=2: tools/list must expose exact 8 tools
	var listRes struct {
		Tools []mcpTool `json:"tools"`
	}
	if err := json.Unmarshal(responses[1].Result, &listRes); err != nil {
		t.Fatalf("decode tools/list: %v", err)
	}
	if len(listRes.Tools) != 8 {
		t.Fatalf("expected 8 MCP tools, got %d", len(listRes.Tools))
	}
	wantTools := []string{
		"ledger_summary", "ledger_accounts", "ledger_budgets", "ledger_transactions",
		"ledger_analytics", "ledger_books", "ledger_ai_parse", "ledger_add_transaction",
	}
	for i, name := range wantTools {
		if listRes.Tools[i].Name != name {
			t.Fatalf("tool[%d] = %q, want %q", i, listRes.Tools[i].Name, name)
		}
	}

	// id=3: ledger_summary
	var sumRes mcpToolResult
	if err := json.Unmarshal(responses[2].Result, &sumRes); err != nil || sumRes.IsError || len(sumRes.Content) == 0 {
		t.Fatalf("unexpected ledger_summary result: %+v", sumRes)
	}
	if !strings.Contains(sumRes.Content[0].Text, `"month_expense_cents": 703200`) {
		t.Fatalf("unexpected ledger_summary text: %s", sumRes.Content[0].Text)
	}

	// id=4: ledger_add_transaction dry-run
	var dryRes mcpToolResult
	if err := json.Unmarshal(responses[3].Result, &dryRes); err != nil || dryRes.IsError {
		t.Fatalf("unexpected dry-run tool result: %+v", dryRes)
	}
	if !strings.Contains(dryRes.Content[0].Text, `"dry_run": true`) {
		t.Fatalf("expected dry_run=true, got: %s", dryRes.Content[0].Text)
	}

	// id=5: ledger_add_transaction confirmed
	var confirmRes mcpToolResult
	if err := json.Unmarshal(responses[4].Result, &confirmRes); err != nil || confirmRes.IsError {
		t.Fatalf("unexpected confirm tool result: %+v", confirmRes)
	}
	if !strings.Contains(confirmRes.Content[0].Text, `"confirmed": true`) {
		t.Fatalf("expected confirmed=true, got: %s", confirmRes.Content[0].Text)
	}

	// id=6: unknown tool -> -32602
	if responses[5].Error == nil || responses[5].Error.Code != -32602 {
		t.Fatalf("expected -32602 for unknown tool, got %+v", responses[5].Error)
	}

	// id=7: unknown method -> -32601
	if responses[6].Error == nil || responses[6].Error.Code != -32601 {
		t.Fatalf("expected -32601 for unknown method, got %+v", responses[6].Error)
	}

	// parse error -> -32700
	if responses[7].Error == nil || responses[7].Error.Code != -32700 {
		t.Fatalf("expected -32700 for parse error, got %+v", responses[7].Error)
	}

	// Verify only 2 HTTP calls were made (summary + confirmed add; dry-run did not hit server)
	mu.Lock()
	defer mu.Unlock()
	if len(*reqs) != 2 {
		t.Fatalf("expected 2 HTTP calls (summary + confirmed add), got %d", len(*reqs))
	}
	if (*reqs)[1].Method != http.MethodPost || !strings.HasPrefix((*reqs)[1].IdempotencyKey, "skyledger-") || (*reqs)[1].BookID != "mcp_book" {
		t.Fatalf("unexpected confirmed MCP write request: %+v", (*reqs)[1])
	}
}
