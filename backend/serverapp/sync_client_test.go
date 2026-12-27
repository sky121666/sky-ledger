package serverapp

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"sky-ledger/internal/modules/accounts"
	"sky-ledger/internal/modules/catalog"
	"sky-ledger/internal/modules/ledger"
	"sky-ledger/internal/platform/config"
	"sky-ledger/internal/platform/crypto"
	"sky-ledger/internal/platform/db"
)

type apiClient struct {
	t      *testing.T
	base   string
	token  string
	client *http.Client
}

func (a *apiClient) do(method, path string, body any, wantStatus int) []byte {
	a.t.Helper()
	var buf bytes.Buffer
	if body != nil {
		if err := json.NewEncoder(&buf).Encode(body); err != nil {
			a.t.Fatal(err)
		}
	}
	req, err := http.NewRequest(method, a.base+"/api/v1/"+path, &buf)
	if err != nil {
		a.t.Fatal(err)
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if a.token != "" {
		req.Header.Set("Authorization", "Bearer "+a.token)
	}
	resp, err := a.client.Do(req)
	if err != nil {
		a.t.Fatal(err)
	}
	defer resp.Body.Close()
	var raw bytes.Buffer
	_, _ = raw.ReadFrom(resp.Body)
	if resp.StatusCode != wantStatus {
		a.t.Fatalf("%s %s: got %d, want %d; body=%s", method, path, resp.StatusCode, wantStatus, raw.String())
	}
	return raw.Bytes()
}

func decodeJSON[T any](t *testing.T, raw []byte) T {
	t.Helper()
	var out T
	if err := json.Unmarshal(raw, &out); err != nil {
		t.Fatalf("decode %s: %v", string(raw), err)
	}
	return out
}

func startCloudInstance(t *testing.T) (*httptest.Server, *db.DB, *apiClient) {
	t.Helper()
	dir := t.TempDir()
	keyBytes := make([]byte, 32)
	_, _ = rand.Read(keyBytes)
	encHex := hex.EncodeToString(keyBytes)
	secretBytes := make([]byte, 32)
	_, _ = rand.Read(secretBytes)
	d, err := db.Open(filepath.Join(dir, "cloud.db"))
	if err != nil {
		t.Fatal(err)
	}
	vault, err := crypto.NewVault(encHex)
	if err != nil {
		t.Fatal(err)
	}
	d.SetVault(vault)
	cfg := config.Config{
		Mode:          "test",
		DBDriver:      "sqlite",
		Path:          filepath.Join(dir, "cloud.db"),
		Secret:        hex.EncodeToString(secretBytes),
		EncryptionKey: encHex,
	}
	router, stopBooks := SetupRouter(d, cfg)
	ts := httptest.NewServer(router)
	t.Cleanup(func() {
		ts.Close()
		stopBooks()
		_ = d.Close()
	})
	cli := &apiClient{t: t, base: ts.URL, client: &http.Client{Timeout: 10 * time.Second}}
	initResp := decodeJSON[struct {
		Token string `json:"token"`
	}](t, cli.do("POST", "auth/init", map[string]any{"username": "Sky", "password": "password123"}, 201))
	cli.token = initResp.Token
	return ts, d, cli
}

func startLocalInstance(t *testing.T) (*LocalServer, string, *apiClient) {
	t.Helper()
	dir := filepath.Join(t.TempDir(), "local")
	srv, err := StartLocal(dir)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if err := srv.Close(ctx); err != nil {
			t.Errorf("local close: %v", err)
		}
	})
	cli := &apiClient{t: t, base: srv.URL, client: &http.Client{Timeout: 10 * time.Second}}
	initResp := decodeJSON[struct {
		Token string `json:"token"`
	}](t, cli.do("POST", "auth/init", map[string]any{"username": "Sky", "password": "password123"}, 201))
	cli.token = initResp.Token
	return srv, dir, cli
}

func pairLocalWithCloud(t *testing.T, cloud, local *apiClient) LocalSyncStatus {
	t.Helper()
	pairCode := decodeJSON[struct {
		Code string `json:"code"`
	}](t, cloud.do("POST", "auth/pairing-codes", nil, 200))
	link := "skyledger://pair?server=" + url.QueryEscape(cloud.base) + "&code=" + url.QueryEscape(pairCode.Code)
	return decodeJSON[LocalSyncStatus](t, local.do("PUT", "local-sync/config", map[string]any{
		"pairing_link": link,
		"enabled":      true,
	}, 200))
}

func TestLocalSyncBidirectionalConvergenceAndConflictHistory(t *testing.T) {
	_, cloudDB, cloud := startCloudInstance(t)
	_, localDir, local := startLocalInstance(t)

	// Cloud router reports local-sync disabled/unconfigured.
	cloudSyncStatus := decodeJSON[LocalSyncStatus](t, cloud.do("GET", "local-sync/status", nil, 200))
	if cloudSyncStatus.Enabled || cloudSyncStatus.Configured || cloudSyncStatus.State != "unconfigured" {
		t.Fatalf("unexpected cloud local-sync status: %+v", cloudSyncStatus)
	}

	// Bind Local to Cloud via V2.1 pairing link.
	cfgStatus := pairLocalWithCloud(t, cloud, local)
	if !cfgStatus.Enabled || !cfgStatus.Configured || cfgStatus.RemoteURL != cloud.base {
		t.Fatalf("unexpected configured status: %+v", cfgStatus)
	}

	// Verify local_sync_state.json has 0600 permissions and encrypts token.
	statePath := filepath.Join(localDir, localSyncStateFile)
	info, err := os.Stat(statePath)
	if err != nil {
		t.Fatal(err)
	}
	if runtime.GOOS != "windows" && info.Mode().Perm() != 0600 {
		t.Fatalf("expected 0600 mode, got %o", info.Mode().Perm())
	}
	stateRaw, err := os.ReadFile(statePath)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(stateRaw), "enc:v1:") {
		t.Fatalf("expected encrypted token in state file: %s", string(stateRaw))
	}

	// Seed shared account & transaction on Cloud.
	cloudAcc := decodeJSON[accounts.Account](t, cloud.do("POST", "accounts", map[string]any{
		"name": "招行卡", "type": "bank", "initial_balance_cents": 100000,
	}, 201))
	cloudTx0 := decodeJSON[ledger.Transaction](t, cloud.do("POST", "transactions", map[string]any{
		"type": "expense", "amount_cents": 2000, "account_id": cloudAcc.ID,
		"occurred_on": "2026-12-20", "remark": "共享午餐", "client_key": "shared-tx-0",
	}, 201))

	// First sync: Local pulls Account + T0.
	run1 := decodeJSON[LocalSyncRunResult](t, local.do("POST", "local-sync/run", nil, 200))
	if run1.Pulled < 2 || run1.Status.State != "synced" {
		t.Fatalf("unexpected initial run: %+v", run1)
	}

	localAccs := decodeJSON[struct {
		Items []accounts.Account `json:"items"`
	}](t, local.do("GET", "accounts", nil, 200))
	if len(localAccs.Items) != 1 || localAccs.Items[0].BalanceCents != 98000 {
		t.Fatalf("unexpected local accounts after pull: %+v", localAccs.Items)
	}
	localAccID := localAccs.Items[0].ID

	localTxs := decodeJSON[struct {
		Items []ledger.Transaction `json:"items"`
	}](t, local.do("GET", "transactions", nil, 200))
	if len(localTxs.Items) != 1 || localTxs.Items[0].ClientKey != "shared-tx-0" {
		t.Fatalf("unexpected local txs after pull: %+v", localTxs.Items)
	}
	localTx0ID := localTxs.Items[0].ID

	// Concurrent offline mutations on Local: new category, tag, budget, new expense, and edit T0.
	localCat := decodeJSON[catalog.Category](t, local.do("POST", "categories", map[string]any{
		"name": "精品咖啡", "type": "expense", "icon": "coffee",
	}, 201))
	local.do("POST", "tags", map[string]any{"name": "同步测试"}, 201)
	local.do("PUT", "budgets/monthly", map[string]any{"month": "2026-12", "limit_cents": 500000}, 200)
	local.do("POST", "transactions", map[string]any{
		"type": "expense", "amount_cents": 3500, "account_id": localAccID,
		"category_id": localCat.ID, "occurred_on": "2026-12-21", "remark": "本地手冲咖啡",
		"tags": []string{"同步测试"},
	}, 201)
	local.do("PUT", fmt.Sprintf("transactions/%d", localTx0ID), map[string]any{
		"type": "expense", "amount_cents": 2600, "account_id": localAccID,
		"occurred_on": "2026-12-20", "remark": "本地改-共享午餐",
	}, 200)

	// Concurrent mutations on Cloud: different expense + edit same T0 (causes conflict!).
	cloud.do("POST", "transactions", map[string]any{
		"type": "expense", "amount_cents": 4500, "account_id": cloudAcc.ID,
		"occurred_on": "2026-12-22", "remark": "云端打车",
	}, 201)
	cloud.do("PUT", fmt.Sprintf("transactions/%d", cloudTx0.ID), map[string]any{
		"type": "expense", "amount_cents": 2400, "account_id": cloudAcc.ID,
		"occurred_on": "2026-12-20", "remark": "云端改-共享午餐",
	}, 200)

	// Trigger bidirectional sync.
	run2 := decodeJSON[LocalSyncRunResult](t, local.do("POST", "local-sync/run", nil, 200))
	if run2.Pushed == 0 || run2.Pulled == 0 {
		t.Fatalf("expected pushed>0 and pulled>0, got %+v", run2)
	}
	if len(run2.Conflicts) == 0 || run2.Status.ConflictCount == 0 || run2.Status.State != "conflict" {
		t.Fatalf("expected conflict preserved, got %+v", run2)
	}

	// Assert 100% convergence of balances: 100000 - 2600 - 3500 - 4500 = 89400.
	const wantBalance = int64(89400)
	cloudAccList := decodeJSON[struct {
		Items []accounts.Account `json:"items"`
	}](t, cloud.do("GET", "accounts", nil, 200))
	localAccList := decodeJSON[struct {
		Items []accounts.Account `json:"items"`
	}](t, local.do("GET", "accounts", nil, 200))
	if cloudAccList.Items[0].BalanceCents != wantBalance || localAccList.Items[0].BalanceCents != wantBalance {
		t.Fatalf("balance mismatch: cloud=%d local=%d want=%d", cloudAccList.Items[0].BalanceCents, localAccList.Items[0].BalanceCents, wantBalance)
	}

	// Assert account_logs latest balance_after_cents matches wantBalance on both sides.
	cloudLogs := decodeJSON[struct {
		Items []accounts.Log `json:"items"`
	}](t, cloud.do("GET", "accounts/logs?page_size=50", nil, 200))
	localLogs := decodeJSON[struct {
		Items []accounts.Log `json:"items"`
	}](t, local.do("GET", "accounts/logs?page_size=50", nil, 200))
	if len(cloudLogs.Items) == 0 || len(localLogs.Items) == 0 {
		t.Fatalf("expected account_logs on both sides: cloud=%d local=%d", len(cloudLogs.Items), len(localLogs.Items))
	}
	if cloudLogs.Items[0].BalanceAfterCents != wantBalance || localLogs.Items[0].BalanceAfterCents != wantBalance {
		t.Fatalf("latest log balance mismatch: cloud=%d local=%d want=%d", cloudLogs.Items[0].BalanceAfterCents, localLogs.Items[0].BalanceAfterCents, wantBalance)
	}

	// Assert all 3 transactions converged identically on both Cloud and Local.
	cloudTxList := decodeJSON[struct {
		Items []ledger.Transaction `json:"items"`
	}](t, cloud.do("GET", "transactions?page_size=50", nil, 200))
	localTxList := decodeJSON[struct {
		Items []ledger.Transaction `json:"items"`
	}](t, local.do("GET", "transactions?page_size=50", nil, 200))
	if len(cloudTxList.Items) != 3 || len(localTxList.Items) != 3 {
		t.Fatalf("expected 3 txs on both sides, got cloud=%d local=%d", len(cloudTxList.Items), len(localTxList.Items))
	}
	for i := range 3 {
		c, l := cloudTxList.Items[i], localTxList.Items[i]
		if c.AmountCents != l.AmountCents || c.Remark != l.Remark || c.OccurredOn != l.OccurredOn || c.CategoryName != l.CategoryName {
			t.Fatalf("tx[%d] mismatch:\ncloud=%+v\nlocal=%+v", i, c, l)
		}
	}

	// Assert conflict history preserved Cloud's overridden version ("云端改-共享午餐") in transaction_history on Cloud AND Local.
	var cloudHistCount int
	if err := cloudDB.RO.QueryRow(`select count(*) from transaction_history where transaction_id=? and before_json like '%云端改-共享午餐%'`, cloudTx0.ID).Scan(&cloudHistCount); err != nil || cloudHistCount == 0 {
		t.Fatalf("expected cloud conflict history preserved, count=%d err=%v", cloudHistCount, err)
	}
	localDB, err := db.OpenSQLiteReadOnly(filepath.Join(localDir, "ledger.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer localDB.Close()
	var localHistCount int
	if err := localDB.RO.QueryRow(`select count(*) from transaction_history where transaction_id=? and before_json like '%云端改-共享午餐%'`, localTx0ID).Scan(&localHistCount); err != nil || localHistCount == 0 {
		t.Fatalf("expected local conflict history preserved, count=%d err=%v", localHistCount, err)
	}

	// Second immediate run must be a no-op (no echo loop).
	run3 := decodeJSON[LocalSyncRunResult](t, local.do("POST", "local-sync/run", nil, 200))
	if run3.Pushed != 0 || run3.Pulled != 0 {
		t.Fatalf("expected zero echo on repeat run, got %+v", run3)
	}
}

func TestLocalSyncEpochResetRequired(t *testing.T) {
	_, cloudDB, cloud := startCloudInstance(t)
	_, _, local := startLocalInstance(t)
	pairLocalWithCloud(t, cloud, local)

	acc := decodeJSON[accounts.Account](t, cloud.do("POST", "accounts", map[string]any{
		"name": "现金", "type": "cash", "initial_balance_cents": 50000,
	}, 201))
	cloud.do("POST", "transactions", map[string]any{
		"type": "expense", "amount_cents": 1000, "account_id": acc.ID,
		"occurred_on": "2026-12-20", "remark": "第一笔", "client_key": "ep-tx-1",
	}, 201)

	run1 := decodeJSON[LocalSyncRunResult](t, local.do("POST", "local-sync/run", nil, 200))
	oldEpoch := run1.Status.BookEpoch
	if oldEpoch == "" {
		t.Fatal("expected non-empty book_epoch")
	}

	// Rotate book_epoch on Cloud (simulates backup restore / reset).
	if err := cloudDB.WithTx(context.Background(), func(tx *db.Tx) error {
		return db.RotateSyncEpoch(tx)
	}); err != nil {
		t.Fatal(err)
	}
	cloud.do("POST", "transactions", map[string]any{
		"type": "expense", "amount_cents": 2000, "account_id": acc.ID,
		"occurred_on": "2026-12-21", "remark": "重置后新账", "client_key": "ep-tx-2",
	}, 201)

	// Local must recover from 409 reset_required and adopt new book_epoch cleanly.
	run2 := decodeJSON[LocalSyncRunResult](t, local.do("POST", "local-sync/run", nil, 200))
	if run2.Status.BookEpoch == "" || run2.Status.BookEpoch == oldEpoch {
		t.Fatalf("expected rotated book_epoch, old=%q new=%q", oldEpoch, run2.Status.BookEpoch)
	}
	if run2.Status.State != "synced" {
		t.Fatalf("expected synced state after epoch reset, got %+v", run2.Status)
	}
}

func TestLocalSyncUnauthorizedAndDisconnect(t *testing.T) {
	_, _, cloud := startCloudInstance(t)
	_, _, local := startLocalInstance(t)

	const secretToken = "invalid-secret-token-xyz-999"
	local.do("PUT", "local-sync/config", map[string]any{
		"remote_url": cloud.base,
		"token":      secretToken,
		"enabled":    true,
	}, 200)

	// Run fails with upstream 401 (returned as 502 sync_failed); status reports error without leaking raw token.
	local.do("POST", "local-sync/run", nil, 502)
	statusRaw := local.do("GET", "local-sync/status", nil, 200)
	if strings.Contains(string(statusRaw), secretToken) {
		t.Fatalf("status leaked raw token: %s", string(statusRaw))
	}
	st := decodeJSON[LocalSyncStatus](t, statusRaw)
	if st.State != "error" || !strings.Contains(st.LastError, "401") {
		t.Fatalf("expected 401 error state, got %+v", st)
	}

	// Disconnect clears token and returns to unconfigured.
	disc := decodeJSON[LocalSyncStatus](t, local.do("PUT", "local-sync/config", map[string]any{
		"enabled": false,
	}, 200))
	if disc.Enabled || disc.Configured || disc.State != "unconfigured" {
		t.Fatalf("expected unconfigured after disconnect, got %+v", disc)
	}
}

func TestLocalSyncCloseNoGoroutineLeak(t *testing.T) {
	base := runtime.NumGoroutine()
	for range 3 {
		dir := filepath.Join(t.TempDir(), "leak")
		srv, err := StartLocal(dir)
		if err != nil {
			t.Fatal(err)
		}
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		if err := srv.Close(ctx); err != nil {
			cancel()
			t.Fatal(err)
		}
		cancel()
	}
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if runtime.NumGoroutine() <= base+4 {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatalf("possible goroutine leak: base=%d now=%d", base, runtime.NumGoroutine())
}
