package sync_test

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"

	"sky-ledger/internal/modules/accounts"
	"sky-ledger/internal/modules/budgets"
	"sky-ledger/internal/modules/catalog"
	"sky-ledger/internal/modules/ledger"
	"sky-ledger/internal/modules/ops"
	"sky-ledger/internal/modules/sync"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/httpx"

	"github.com/gin-gonic/gin"
)

type harness struct {
	t *testing.T
	d *db.DB
	r *gin.Engine
}

func newHarness(t *testing.T) *harness {
	t.Helper()
	gin.SetMode(gin.TestMode)
	d, err := db.Open(filepath.Join(t.TempDir(), "sync.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { d.Close() })
	if err := catalog.Seed(d.RW); err != nil {
		t.Fatal(err)
	}
	r := gin.New()
	api := httpx.API{RouterGroup: r.Group("/api/v1"), DB: d}
	accounts.Register(api)
	catalog.Register(api)
	budgets.Register(api)
	ledger.Register(api)
	ops.Register(api)
	sync.Register(api)
	return &harness{t: t, d: d, r: r}
}

func (h *harness) do(method, path string, body any) *httptest.ResponseRecorder {
	h.t.Helper()
	var buf bytes.Buffer
	if body != nil {
		if err := json.NewEncoder(&buf).Encode(body); err != nil {
			h.t.Fatal(err)
		}
	}
	req := httptest.NewRequest(method, path, &buf)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	w := httptest.NewRecorder()
	h.r.ServeHTTP(w, req)
	return w
}

func decode[T any](t *testing.T, w *httptest.ResponseRecorder) T {
	t.Helper()
	var out T
	if err := json.Unmarshal(w.Body.Bytes(), &out); err != nil {
		t.Fatalf("decode %s: %v", w.Body.String(), err)
	}
	return out
}

func TestSyncStatusPullAndFiveEntityWriteHooks(t *testing.T) {
	h := newHarness(t)

	w := h.do("GET", "/api/v1/sync/status", nil)
	if w.Code != 200 {
		t.Fatalf("status=%d body=%s", w.Code, w.Body.String())
	}
	st := decode[sync.StatusResponse](t, w)
	if st.BookEpoch == "" || st.LatestSeq != 0 || st.ServerTime == "" {
		t.Fatalf("unexpected initial status: %+v", st)
	}

	// 1. Account create & update (must omit balance_cents)
	w = h.do("POST", "/api/v1/accounts", map[string]any{
		"name": "招行卡", "type": "bank", "initial_balance_cents": 10000,
	})
	if w.Code != 201 {
		t.Fatalf("create account=%d %s", w.Code, w.Body.String())
	}
	acc := decode[accounts.Account](t, w)
	if acc.SyncUID == "" {
		t.Fatal("expected account sync_uid")
	}

	// 2. Category create
	w = h.do("POST", "/api/v1/categories", map[string]any{
		"name": "咖啡", "type": "expense", "icon": "coffee",
	})
	if w.Code != 201 {
		t.Fatalf("create category=%d %s", w.Code, w.Body.String())
	}
	cat := decode[catalog.Category](t, w)

	// 3. Tag create
	w = h.do("POST", "/api/v1/tags", map[string]any{"name": "同步测试"})
	if w.Code != 201 {
		t.Fatalf("create tag=%d %s", w.Code, w.Body.String())
	}
	tag := decode[catalog.Tag](t, w)

	// 4. Budget upsert
	w = h.do("PUT", "/api/v1/budgets/monthly", map[string]any{
		"month": "2026-12", "limit_cents": 500000,
	})
	if w.Code != 200 {
		t.Fatalf("upsert budget=%d %s", w.Code, w.Body.String())
	}
	bgt := decode[budgets.SyncRow](t, w)

	// 5. Transaction create -> update -> delete -> restore
	w = h.do("POST", "/api/v1/transactions", map[string]any{
		"type": "expense", "amount_cents": 3500, "account_id": acc.ID,
		"category_id": cat.ID, "occurred_on": "2026-12-20", "remark": "拿铁",
		"client_key": "tx-ck-1",
	})
	if w.Code != 201 {
		t.Fatalf("create tx=%d %s", w.Code, w.Body.String())
	}
	tx := decode[ledger.Transaction](t, w)

	w = h.do("DELETE", "/api/v1/transactions/"+itoa(tx.ID), nil)
	if w.Code != 200 {
		t.Fatalf("delete tx=%d %s", w.Code, w.Body.String())
	}
	w = h.do("GET", "/api/v1/transactions/trash", nil)
	if w.Code != 200 {
		t.Fatalf("trash=%d %s", w.Code, w.Body.String())
	}
	var trash struct {
		Items []struct {
			ID           int64  `json:"id"`
			PreviewToken string `json:"preview_token"`
			Before       struct {
				UpdatedAt string `json:"updated_at"`
			} `json:"before"`
		} `json:"items"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &trash); err != nil || len(trash.Items) == 0 {
		t.Fatalf("expected trash item, got %s", w.Body.String())
	}
	w = h.do("POST", "/api/v1/transactions/"+itoa(tx.ID)+"/restore", map[string]any{
		"version_id":      trash.Items[0].ID,
		"preview_token":   trash.Items[0].PreviewToken,
		"base_updated_at": trash.Items[0].Before.UpdatedAt,
		"confirm":         "restore",
	})
	if w.Code != 200 {
		t.Fatalf("restore tx=%d %s", w.Code, w.Body.String())
	}

	// Delete tag, budget
	if w = h.do("DELETE", "/api/v1/tags/"+itoa(tag.ID), nil); w.Code != 200 {
		t.Fatalf("delete tag=%d %s", w.Code, w.Body.String())
	}
	if w = h.do("DELETE", "/api/v1/budgets/"+itoa(bgt.ID), nil); w.Code != 200 {
		t.Fatalf("delete budget=%d %s", w.Code, w.Body.String())
	}

	// Pull with pagination (limit=3)
	var all []sync.ChangeItem
	since := int64(0)
	for {
		w = h.do("GET", "/api/v1/sync/pull?since_seq="+itoa(since)+"&limit=3&book_epoch="+st.BookEpoch, nil)
		if w.Code != 200 {
			t.Fatalf("pull=%d %s", w.Code, w.Body.String())
		}
		page := decode[sync.PullResponse](t, w)
		all = append(all, page.Changes...)
		since = page.NextSeq
		if !page.HasMore {
			break
		}
	}
	// Expected: account upsert, category upsert, tag upsert, budget upsert,
	// tx create, tx delete, tx restore, tag delete, budget delete = 9 changes.
	// Crucially, tx posting must NOT have emitted any extra accounts change!
	if len(all) != 9 {
		t.Fatalf("expected 9 sync changes, got %d: %+v", len(all), all)
	}
	accPayload := map[string]any{}
	if err := json.Unmarshal(all[0].Payload, &accPayload); err != nil {
		t.Fatal(err)
	}
	if _, hasBal := accPayload["balance_cents"]; hasBal {
		t.Fatalf("account sync payload must not contain balance_cents: %v", accPayload)
	}

	// Wrong book_epoch -> 409 reset_required
	w = h.do("GET", "/api/v1/sync/pull?book_epoch=stale-epoch", nil)
	if w.Code != http.StatusConflict {
		t.Fatalf("expected 409, got %d %s", w.Code, w.Body.String())
	}
	var errEnv struct {
		Error struct {
			Code string `json:"code"`
		} `json:"error"`
	}
	_ = json.Unmarshal(w.Body.Bytes(), &errEnv)
	if errEnv.Error.Code != "reset_required" {
		t.Fatalf("expected error.code=reset_required, got %+v", errEnv)
	}
}

func TestSyncPushAllEntitiesIdempotencyAndConflictPreservation(t *testing.T) {
	h := newHarness(t)
	st := decode[sync.StatusResponse](t, h.do("GET", "/api/v1/sync/status", nil))

	// Wrong epoch on push -> 409 reset_required
	w := h.do("POST", "/api/v1/sync/push", map[string]any{
		"book_epoch": "wrong-epoch",
		"device_id":  "ios-1",
		"operations": []any{},
	})
	if w.Code != http.StatusConflict {
		t.Fatalf("expected 409 on wrong epoch push, got %d %s", w.Code, w.Body.String())
	}

	// Push create across accounts, categories, tags, budgets + one invalid op (savepoint isolation)
	pushBody := map[string]any{
		"book_epoch": st.BookEpoch,
		"device_id":  "ios-phone-1",
		"operations": []map[string]any{
			{
				"op_id": "op-acc-1", "entity_type": "accounts", "op": "upsert", "client_key": "uid-acc-1",
				"payload": map[string]any{"name": "现金", "type": "cash", "initial_balance_cents": 50000},
			},
			{
				"op_id": "op-cat-1", "entity_type": "categories", "op": "upsert", "client_key": "uid-cat-1",
				"payload": map[string]any{"name": "打车", "type": "expense", "icon": "car"},
			},
			{
				"op_id": "op-tag-1", "entity_type": "tags", "op": "upsert", "client_key": "uid-tag-1",
				"payload": map[string]any{"name": "加班"},
			},
			{
				"op_id": "op-bad-1", "entity_type": "accounts", "op": "upsert",
				"payload": map[string]any{"name": "", "type": "invalid"},
			},
		},
	}
	w = h.do("POST", "/api/v1/sync/push", pushBody)
	if w.Code != 200 {
		t.Fatalf("push=%d %s", w.Code, w.Body.String())
	}
	res := decode[sync.PushResponse](t, w)
	if len(res.Results) != 4 || res.Results[0].Status != "applied" || res.Results[1].Status != "applied" ||
		res.Results[2].Status != "applied" || res.Results[3].Status != "error" {
		t.Fatalf("unexpected push results: %+v", res.Results)
	}
	accID := res.Results[0].EntityID
	catID := res.Results[1].EntityID

	// Idempotent replay of exact same batch must return same results without increasing latest_seq.
	seqBeforeReplay := res.LatestSeq
	w = h.do("POST", "/api/v1/sync/push", pushBody)
	if w.Code != 200 {
		t.Fatalf("replay=%d %s", w.Code, w.Body.String())
	}
	replay := decode[sync.PushResponse](t, w)
	if replay.LatestSeq != seqBeforeReplay || replay.Results[0].EntityID != accID {
		t.Fatalf("replay mutated state: before=%d after=%d", seqBeforeReplay, replay.LatestSeq)
	}

	// Reusing op_id with different payload -> conflict
	w = h.do("POST", "/api/v1/sync/push", map[string]any{
		"book_epoch": st.BookEpoch,
		"device_id":  "ios-phone-1",
		"operations": []map[string]any{
			{
				"op_id": "op-acc-1", "entity_type": "accounts", "op": "upsert", "client_key": "uid-acc-1",
				"payload": map[string]any{"name": "篡改名", "type": "cash"},
			},
		},
	})
	conflictReplay := decode[sync.PushResponse](t, w)
	if conflictReplay.Results[0].Status != "conflict" {
		t.Fatalf("expected conflict on reused op_id, got %+v", conflictReplay.Results[0])
	}

	// Create transaction + budget via push
	w = h.do("POST", "/api/v1/sync/push", map[string]any{
		"book_epoch": st.BookEpoch,
		"device_id":  "ios-phone-1",
		"operations": []map[string]any{
			{
				"op_id": "op-bgt-1", "entity_type": "budgets", "op": "upsert", "client_key": "uid-bgt-1",
				"payload": map[string]any{"month": "2026-12", "category_id": catID, "limit_cents": 80000},
			},
			{
				"op_id": "op-tx-1", "entity_type": "transactions", "op": "upsert", "client_key": "tx-sync-1",
				"payload": map[string]any{
					"type": "expense", "amount_cents": 2500, "account_id": accID,
					"category_id": catID, "occurred_on": "2026-12-21", "remark": "原始打车",
				},
			},
		},
	})
	if w.Code != 200 {
		t.Fatalf("push tx+budget=%d %s", w.Code, w.Body.String())
	}
	res2 := decode[sync.PushResponse](t, w)
	txID := res2.Results[1].EntityID

	// Read server transaction v1
	var txV1 ledger.Transaction
	if err := json.Unmarshal(mustMarshal(t, res2.Results[1].Entity), &txV1); err != nil {
		t.Fatal(err)
	}

	// Device B updates the transaction on server (v1 -> v2)
	w = h.do("PUT", "/api/v1/transactions/"+itoa(txID), map[string]any{
		"type": "expense", "amount_cents": 3000, "account_id": accID,
		"category_id": catID, "occurred_on": "2026-12-21", "remark": "设备B修改",
		"base_updated_at": txV1.UpdatedAt,
	})
	if w.Code != 200 {
		t.Fatalf("device B update=%d %s", w.Code, w.Body.String())
	}
	txV2 := decode[ledger.Transaction](t, w)
	if txV2.UpdatedAt == txV1.UpdatedAt {
		t.Fatalf("expected updated_at to advance: %s", txV2.UpdatedAt)
	}

	// Device A offline pushes stale edit based on txV1.UpdatedAt ->
	// must apply new edit, preserve txV2 in transaction_history, and return conflict_preserved=true + previous_transaction=txV2!
	w = h.do("POST", "/api/v1/sync/push", map[string]any{
		"book_epoch": st.BookEpoch,
		"device_id":  "ios-phone-1",
		"operations": []map[string]any{
			{
				"op_id": "op-tx-conflict-1", "entity_type": "transactions", "op": "upsert",
				"entity_id": txID, "base_updated_at": txV1.UpdatedAt,
				"payload": map[string]any{
					"type": "expense", "amount_cents": 4200, "account_id": accID,
					"category_id": catID, "occurred_on": "2026-12-21", "remark": "设备A离线修改",
				},
			},
		},
	})
	if w.Code != 200 {
		t.Fatalf("conflict push=%d %s", w.Code, w.Body.String())
	}
	conflictRes := decode[sync.PushResponse](t, w)
	opRes := conflictRes.Results[0]
	if opRes.Status != "applied" || !opRes.ConflictPreserved || opRes.PreviousTransaction == nil {
		t.Fatalf("expected conflict_preserved applied result, got %+v", opRes)
	}
	if opRes.PreviousTransaction.AmountCents != 3000 || opRes.PreviousTransaction.Remark != "设备B修改" {
		t.Fatalf("unexpected previous_transaction: %+v", opRes.PreviousTransaction)
	}
	// Verify transaction_history has the preserved v2->v3 entry and passes ValidateHistory!
	if err := ledger.ValidateHistory(h.d.RO); err != nil {
		t.Fatalf("ValidateHistory failed after conflict push: %v", err)
	}
	var histCount int
	if err := h.d.RO.QueryRow("select count(*) from transaction_history where transaction_id=?", txID).Scan(&histCount); err != nil || histCount != 3 {
		t.Fatalf("expected 3 history rows (create, v1->v2, v2->v3), got %d err=%v", histCount, err)
	}

	// Verify actor_device_id was recorded on sync_changes.
	pullRes := decode[sync.PullResponse](t, h.do("GET", "/api/v1/sync/pull?since_seq=0", nil))
	last := pullRes.Changes[len(pullRes.Changes)-1]
	if last.ActorDeviceID != "ios-phone-1" || last.EntityType != "transactions" || last.EntityID != txID {
		t.Fatalf("unexpected last sync change: %+v", last)
	}
}

func mustMarshal(t *testing.T, v any) []byte {
	t.Helper()
	b, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func itoa(n int64) string {
	b, _ := json.Marshal(n)
	return string(b)
}
