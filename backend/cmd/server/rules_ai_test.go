package main

import (
	"testing"
)

func TestAnalyzeAndApplyAIRulesFlow(t *testing.T) {
	f := setup(t)
	acc := f.create("/accounts", object{"name": "招行卡", "type": "bank", "initial_balance_cents": 100000})["id"]
	// Create uncategorized transactions covering an existing category (饮品) and a new category (快递物流).
	f.create("/transactions", object{"type": "expense", "amount_cents": 1800, "account_id": acc, "occurred_on": "2026-12-10", "remark": "顺丰速运 · 寄件"})
	f.create("/transactions", object{"type": "expense", "amount_cents": 2200, "account_id": acc, "occurred_on": "2026-12-11", "remark": "顺丰速运 · 取件"})
	f.create("/transactions", object{"type": "expense", "amount_cents": 1600, "account_id": acc, "occurred_on": "2026-12-12", "remark": "瑞幸咖啡 · 拿铁"})

	// Local analysis with allow_create_category=true should propose both.
	res := f.request("POST", "/ai/analyze-rules", object{"use_ai": false, "allow_create_category": true}, 200, "")
	eq(t, res["source"], "local")
	eq(t, res["uncategorized_count"], 3)
	proposals := res["proposals"].([]any)
	if len(proposals) < 2 {
		t.Fatalf("expected >= 2 proposals, got %v", proposals)
	}

	applyBody := object{
		"create_categories":      true,
		"create_rules":           true,
		"apply_to_uncategorized": true,
		"items": []object{
			{
				"pattern": "顺丰速运", "field": "merchant", "mode": "contains", "type": "expense",
				"new_category": object{"name": "快递物流", "icon": "package"}, "priority": 100,
			},
			{
				"pattern": "瑞幸咖啡", "field": "merchant", "mode": "contains", "type": "expense",
				"category_id": 8, "priority": 100,
			},
		},
	}
	applied := f.request("POST", "/rules/ai-apply", applyBody, 200, "")
	eq(t, applied["created_categories"], 1)
	eq(t, applied["created_rules"], 2)
	eq(t, applied["classified_transactions"], 3)

	// Idempotent second apply should create nothing new.
	again := f.request("POST", "/rules/ai-apply", applyBody, 200, "")
	eq(t, again["created_categories"], 0)
	eq(t, again["created_rules"], 0)
	eq(t, again["classified_transactions"], 0)

	// Verify transactions now carry the created category.
	txs := rows(f.get("/transactions?page=1&page_size=20"))
	for _, raw := range txs {
		tx := raw.(object)
		if tx["category_id"] == nil {
			t.Fatalf("expected transaction %v to be categorized", tx)
		}
	}
	// Reject creating new categories when create_categories=false.
	f.request("POST", "/rules/ai-apply", object{
		"create_categories": false, "create_rules": true, "apply_to_uncategorized": false,
		"items": []object{{"pattern": "宠物店", "field": "merchant", "mode": "contains", "type": "expense", "new_category": object{"name": "新宠物", "icon": "paw-print"}}},
	}, 400, "")
}
