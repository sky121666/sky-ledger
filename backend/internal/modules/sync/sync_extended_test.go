package sync_test

import (
	"fmt"
	"testing"

	"sky-ledger/internal/modules/accounts"
	"sky-ledger/internal/modules/budgets"
	"sky-ledger/internal/modules/catalog"
	"sky-ledger/internal/modules/inventory"
	"sky-ledger/internal/modules/ledger"
	"sky-ledger/internal/modules/liabilities"
	"sky-ledger/internal/modules/sync"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/httpx"

	"github.com/gin-gonic/gin"
)

func newExtendedHarness(t *testing.T) *harness {
	t.Helper()
	gin.SetMode(gin.TestMode)
	d, err := db.Open(t.TempDir() + "/sync_ext.db")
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
	liabilities.Register(api)
	inventory.Register(api)
	sync.Register(api)
	return &harness{t: t, d: d, r: r}
}

func TestExtendedDomainsWriteHooksPullAndPush(t *testing.T) {
	h := newExtendedHarness(t)

	// Seed base account (credit card), expense category, and a transaction for share_plans.
	w := h.do("POST", "/api/v1/accounts", map[string]any{"name": "招行信用卡", "type": "credit", "initial_balance_cents": 0})
	if w.Code != 201 {
		t.Fatalf("create account: %d %s", w.Code, w.Body.String())
	}
	acc := decode[accounts.Account](t, w)

	var expCatID int64
	if err := h.d.RO.QueryRow("select id from categories where type='expense' order by id limit 1").Scan(&expCatID); err != nil {
		t.Fatal(err)
	}

	w = h.do("POST", "/api/v1/transactions", map[string]any{
		"type": "expense", "amount_cents": 20000, "account_id": acc.ID, "category_id": expCatID,
		"occurred_on": "2026-04-01", "remark": "聚餐",
	})
	if w.Code != 201 {
		t.Fatalf("create tx: %d %s", w.Code, w.Body.String())
	}
	tx := decode[ledger.Transaction](t, w)

	// 1. templates
	w = h.do("POST", "/api/v1/templates", map[string]any{
		"name": "早饭模板", "type": "expense", "amount_cents": 1500, "account_id": acc.ID, "category_id": expCatID,
	})
	if w.Code != 201 {
		t.Fatalf("create template: %d %s", w.Code, w.Body.String())
	}
	// 2. recurring_rules
	w = h.do("POST", "/api/v1/recurring", map[string]any{
		"name": "房租", "type": "expense", "amount_cents": 300000, "account_id": acc.ID, "category_id": expCatID,
		"frequency": "monthly", "next_run_on": "2026-05-01",
	})
	if w.Code != 201 {
		t.Fatalf("create recurring: %d %s", w.Code, w.Body.String())
	}
	// 3. category_rules
	w = h.do("POST", "/api/v1/rules", map[string]any{
		"field": "merchant", "mode": "contains", "pattern": "星巴克", "type": "expense",
		"category_id": expCatID, "priority": 10, "enabled": true,
	})
	if w.Code != 201 {
		t.Fatalf("create category_rule: %d %s", w.Code, w.Body.String())
	}
	// 4. savings_goals
	w = h.do("POST", "/api/v1/budgets/plans/goals", map[string]any{
		"client_key": "goal_trip_1", "name": "旅行基金", "target_cents": 500000, "due_on": "2026-12-31",
	})
	if w.Code != 201 {
		t.Fatalf("create savings_goal: %d %s", w.Code, w.Body.String())
	}
	// 5. liabilities (plans)
	w = h.do("POST", "/api/v1/liabilities/plans", map[string]any{
		"name": "电脑分期", "account_id": acc.ID, "total_cents": 120000, "installment_cents": 10000, "due_day": 15,
	})
	if w.Code != 201 {
		t.Fatalf("create plan: %d %s", w.Code, w.Body.String())
	}
	// 6. lendings
	w = h.do("POST", "/api/v1/liabilities/lendings", map[string]any{
		"direction": "lent", "counterparty": "张三", "principal_cents": 50000, "due_date": "2026-06-01",
	})
	if w.Code != 201 {
		t.Fatalf("create lending: %d %s", w.Code, w.Body.String())
	}
	// 7. card_settings
	w = h.do("PUT", fmt.Sprintf("/api/v1/liabilities/cards/%d", acc.ID), map[string]any{
		"version": 0, "statement_day": 10, "due_day": 28, "minimum_bps": 1000, "minimum_floor_cents": 1000, "opening_cents": 0,
	})
	if w.Code != 200 {
		t.Fatalf("put card_settings: %d %s", w.Code, w.Body.String())
	}
	// 8. inventory_items
	w = h.do("POST", "/api/v1/inventory/items", map[string]any{
		"name": "布洛芬", "category": "药品", "is_medicine": true, "unit": "盒",
	})
	if w.Code != 201 {
		t.Fatalf("create inventory_item: %d %s", w.Code, w.Body.String())
	}
	// 9. share_plans
	w = h.do("PUT", fmt.Sprintf("/api/v1/transactions/%d/sharing", tx.ID), map[string]any{
		"base_updated_at": tx.UpdatedAt, "base_refunded_cents": 0,
		"mode": "custom", "participants": []map[string]any{{"name": "李四", "amount_cents": 10000}},
	})
	if w.Code != 200 {
		t.Fatalf("put share_plan: %d %s", w.Code, w.Body.String())
	}

	// Pull all changes and verify all 9 extended entity types appear.
	status := decode[sync.StatusResponse](t, h.do("GET", "/api/v1/sync/status", nil))
	pullResp := decode[sync.PullResponse](t, h.do("GET", "/api/v1/sync/pull?since_seq=0&limit=200", nil))
	seen := map[string]bool{}
	for _, ch := range pullResp.Changes {
		if ch.Op == "upsert" {
			seen[ch.EntityType] = true
		}
	}
	wantTypes := []string{
		"templates", "recurring_rules", "category_rules", "savings_goals",
		"liabilities", "lendings", "card_settings", "inventory_items", "share_plans",
	}
	for _, et := range wantTypes {
		if !seen[et] {
			t.Fatalf("missing sync_changes upsert for %q", et)
		}
	}

	// Test POST /api/v1/sync/push upsert + idempotent replay + delete across extended domains.
	pushReq := map[string]any{
		"book_epoch": status.BookEpoch,
		"device_id":  "dev-ext-1",
		"operations": []map[string]any{
			{
				"op_id": "op-tpl-1", "entity_type": "templates", "op": "upsert", "client_key": "uid-tpl-push-1",
				"payload": map[string]any{"name": "推送模板", "type": "expense", "amount_cents": 880, "account_id": acc.ID, "category_id": expCatID},
			},
			{
				"op_id": "op-rec-1", "entity_type": "recurring_rules", "op": "upsert", "client_key": "uid-rec-push-1",
				"payload": map[string]any{"name": "推送周期", "type": "expense", "amount_cents": 1200, "account_id": acc.ID, "category_id": expCatID, "frequency": "monthly", "next_run_on": "2026-06-01"},
			},
			{
				"op_id": "op-rule-1", "entity_type": "category_rules", "op": "upsert", "client_key": "uid-rule-push-1",
				"payload": map[string]any{"field": "description", "mode": "contains", "pattern": "瑞幸", "type": "expense", "category_id": expCatID, "priority": 20, "enabled": true},
			},
			{
				"op_id": "op-goal-1", "entity_type": "savings_goals", "op": "upsert", "client_key": "uid-goal-push-1",
				"payload": map[string]any{"client_key": "goal_push_1", "name": "推送目标", "target_cents": 100000, "due_on": "2026-10-01", "version": 1, "entries": []map[string]any{{"client_key": "ent_push_1", "amount_cents": 20000, "occurred_on": "2026-04-02", "note": "首笔", "revoked": false}}},
			},
			{
				"op_id": "op-plan-1", "entity_type": "liabilities", "op": "upsert", "client_key": "uid-plan-push-1",
				"payload": map[string]any{"name": "推送分期", "account_id": acc.ID, "total_cents": 60000, "remaining_cents": 60000, "installment_cents": 10000, "due_day": 10, "status": "active"},
			},
			{
				"op_id": "op-lend-1", "entity_type": "lendings", "op": "upsert", "client_key": "uid-lend-push-1",
				"payload": map[string]any{"direction": "borrowed", "counterparty": "王五", "principal_cents": 30000, "remaining_cents": 30000, "status": "open"},
			},
			{
				"op_id": "op-inv-1", "entity_type": "inventory_items", "op": "upsert", "client_key": "uid-inv-push-1",
				"payload": map[string]any{"name": "牛奶", "category": "食品", "unit": "箱", "needs_restock": false},
			},
			{
				"op_id": "op-card-1", "entity_type": "card_settings", "op": "upsert", "entity_id": acc.ID, "client_key": "uid-card-push-1",
				"payload": map[string]any{"account_id": acc.ID, "statement_day": 12, "due_day": 25, "minimum_bps": 500, "minimum_floor_cents": 500, "opening_cents": 0, "manual_minimum_cents": 0, "manual_statement_on": "", "version": 2},
			},
			{
				"op_id": "op-share-1", "entity_type": "share_plans", "op": "upsert", "client_key": "uid-share-push-1",
				"payload": map[string]any{"transaction_id": tx.ID, "mode": "custom", "basis_cents": 20000, "expected_cents": 8000, "participants_json": `[{"name":"王六","amount_cents":8000}]`},
			},
		},
	}
	w = h.do("POST", "/api/v1/sync/push", pushReq)
	if w.Code != 200 {
		t.Fatalf("push extended: %d %s", w.Code, w.Body.String())
	}
	pushResp := decode[sync.PushResponse](t, w)
	for _, r := range pushResp.Results {
		if r.Status != "applied" {
			t.Fatalf("push op %s (%s) status=%s msg=%s", r.OpID, r.EntityType, r.Status, r.Message)
		}
	}

	// Idempotent replay of the exact same batch returns identical results.
	w2 := h.do("POST", "/api/v1/sync/push", pushReq)
	if w2.Code != 200 {
		t.Fatalf("replay push extended: %d %s", w2.Code, w2.Body.String())
	}
	replayResp := decode[sync.PushResponse](t, w2)
	if len(replayResp.Results) != len(pushResp.Results) {
		t.Fatalf("replay count mismatch: %d != %d", len(replayResp.Results), len(pushResp.Results))
	}

	// Delete pushed inventory_item via sync/push by client_key.
	w3 := h.do("POST", "/api/v1/sync/push", map[string]any{
		"book_epoch": status.BookEpoch,
		"device_id":  "dev-ext-1",
		"operations": []map[string]any{
			{"op_id": "op-inv-del-1", "entity_type": "inventory_items", "op": "delete", "client_key": "uid-inv-push-1"},
		},
	})
	if w3.Code != 200 {
		t.Fatalf("delete push: %d %s", w3.Code, w3.Body.String())
	}
	delResp := decode[sync.PushResponse](t, w3)
	if len(delResp.Results) != 1 || delResp.Results[0].Status != "applied" {
		t.Fatalf("unexpected delete result: %+v", delResp.Results)
	}
	var cnt int
	if err := h.d.RO.QueryRow("select count(*) from inventory_items where sync_uid='uid-inv-push-1'").Scan(&cnt); err != nil || cnt != 0 {
		t.Fatalf("expected deleted inventory_item, count=%d err=%v", cnt, err)
	}
}
