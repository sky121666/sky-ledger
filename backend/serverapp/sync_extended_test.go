package serverapp

import (
	"fmt"
	"strings"
	"testing"

	"sky-ledger/internal/modules/accounts"
	"sky-ledger/internal/modules/catalog"
	"sky-ledger/internal/modules/ledger"
	modsync "sky-ledger/internal/modules/sync"
)

func TestLocalToCloudBidirectionalSyncExtendedDomains(t *testing.T) {
	cloudTS, cloudDB, cloudAPI := startCloudInstance(t)
	_, _, localAPI := startLocalInstance(t)

	// Pair local instance with cloud.
	localAPI.do("PUT", "local-sync/config", map[string]any{
		"remote_url": cloudTS.URL,
		"token":      cloudAPI.token,
		"enabled":    true,
	}, 200)

	// 1. Local creates a credit account, transaction, and all extended domain entities.
	localAcc := decodeJSON[accounts.Account](t, localAPI.do("POST", "accounts", map[string]any{
		"name": "招行双币卡", "type": "credit", "initial_balance_cents": 0,
	}, 201))
	localCats := decodeJSON[struct {
		Items []catalog.Category `json:"items"`
	}](t, localAPI.do("GET", "categories?type=expense", nil, 200))
	if len(localCats.Items) == 0 {
		t.Fatal("missing default expense categories")
	}
	localCatID := localCats.Items[0].ID

	localTx := decodeJSON[ledger.Transaction](t, localAPI.do("POST", "transactions", map[string]any{
		"type": "expense", "amount_cents": 18000, "account_id": localAcc.ID, "category_id": localCatID,
		"occurred_on": "2026-04-05", "remark": "团队聚餐",
	}, 201))

	localAPI.do("POST", "templates", map[string]any{
		"name": "咖啡模板", "type": "expense", "amount_cents": 2500, "account_id": localAcc.ID, "category_id": localCatID,
	}, 201)
	localAPI.do("POST", "recurring", map[string]any{
		"name": "宽带月费", "type": "expense", "amount_cents": 9900, "account_id": localAcc.ID, "category_id": localCatID,
		"frequency": "monthly", "next_run_on": "2026-05-05",
	}, 201)
	localAPI.do("POST", "rules", map[string]any{
		"field": "merchant", "mode": "contains", "pattern": "滴滴", "type": "expense",
		"category_id": localCatID, "priority": 50, "enabled": true,
	}, 201)
	localAPI.do("POST", "budgets/plans/goals", map[string]any{
		"client_key": "goal_local_1", "name": "换电脑", "target_cents": 800000, "due_on": "2026-11-11",
	}, 201)
	localAPI.do("POST", "liabilities/plans", map[string]any{
		"name": "手机分期", "account_id": localAcc.ID, "total_cents": 600000, "installment_cents": 50000, "due_day": 18,
	}, 201)
	localAPI.do("POST", "liabilities/lendings", map[string]any{
		"direction": "lent", "counterparty": "小明", "principal_cents": 20000, "due_date": "2026-07-01",
	}, 201)
	localAPI.do("PUT", fmt.Sprintf("liabilities/cards/%d", localAcc.ID), map[string]any{
		"version": 0, "statement_day": 8, "due_day": 26, "minimum_bps": 1000, "minimum_floor_cents": 1000, "opening_cents": 0,
	}, 200)
	localAPI.do("POST", "inventory/items", map[string]any{
		"name": "抽纸", "category": "日用", "unit": "提",
	}, 201)
	localAPI.do("PUT", fmt.Sprintf("transactions/%d/sharing", localTx.ID), map[string]any{
		"base_updated_at": localTx.UpdatedAt, "base_refunded_cents": 0,
		"mode": "custom", "participants": []map[string]any{{"name": "小红", "amount_cents": 9000}},
	}, 200)

	// Push local -> cloud.
	localAPI.do("POST", "local-sync/run", nil, 200)

	// Verify all 9 extended entities landed on cloud.
	for _, tc := range []struct {
		table string
		where string
	}{
		{"templates", "body like '%咖啡模板%'"},
		{"recurring", "body like '%宽带月费%'"},
		{"category_rules", "pattern='滴滴'"},
		{"savings_goals", "client_key='goal_local_1'"},
		{"plans", "name='手机分期'"},
		{"lendings", "counterparty='小明'"},
		{"card_settings", "statement_day=8 and due_day=26"},
		{"inventory_items", "name='抽纸'"},
		{"share_plans", "expected_cents=9000"},
	} {
		var n int
		if err := cloudDB.RO.QueryRow("select count(*) from " + tc.table + " where " + tc.where).Scan(&n); err != nil || n != 1 {
			t.Fatalf("cloud missing %s (%s): count=%d err=%v", tc.table, tc.where, n, err)
		}
	}

	// 2. Cloud creates new extended entities -> pull into local, verify convergence and zero local echo.
	var cloudCatID int64
	if err := cloudDB.RO.QueryRow("select id from categories where type='expense' order by id limit 1").Scan(&cloudCatID); err != nil {
		t.Fatal(err)
	}
	cloudAPI.do("POST", "rules", map[string]any{
		"field": "description", "mode": "contains", "pattern": "美团", "type": "expense",
		"category_id": cloudCatID, "priority": 80, "enabled": true,
	}, 201)
	cloudAPI.do("POST", "inventory/items", map[string]any{
		"name": "牙膏", "category": "日用", "unit": "支",
	}, 201)
	cloudAPI.do("POST", "liabilities/lendings", map[string]any{
		"direction": "borrowed", "counterparty": "老王", "principal_cents": 15000, "due_date": "2026-08-01",
	}, 201)

	beforePull := decodeJSON[modsync.StatusResponse](t, localAPI.do("GET", "sync/status", nil, 200))
	localAPI.do("POST", "local-sync/run", nil, 200)
	afterPull := decodeJSON[modsync.StatusResponse](t, localAPI.do("GET", "sync/status", nil, 200))
	if afterPull.LatestSeq != beforePull.LatestSeq {
		t.Fatalf("pull caused local sync_changes echo: before=%d after=%d", beforePull.LatestSeq, afterPull.LatestSeq)
	}

	if body := string(localAPI.do("GET", "rules", nil, 200)); !strings.Contains(body, "美团") {
		t.Fatalf("local missing pulled category_rule: %s", body)
	}
	if body := string(localAPI.do("GET", "inventory", nil, 200)); !strings.Contains(body, "牙膏") {
		t.Fatalf("local missing pulled inventory_item: %s", body)
	}
	if body := string(localAPI.do("GET", "liabilities/lendings", nil, 200)); !strings.Contains(body, "老王") {
		t.Fatalf("local missing pulled lending: %s", body)
	}
}
