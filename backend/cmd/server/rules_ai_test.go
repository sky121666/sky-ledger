package main

import (
	"net/http"
	"testing"
)

func TestAnalyzeAndApplyAIRulesFlow(t *testing.T) {
	f := setup(t)
	acc := f.create("/accounts", object{"name": "招行卡", "type": "bank", "initial_balance_cents": 100000})["id"]
	// Create an uncategorized transaction first, then add an enabled rule matching it
	// so it simulates a legacy uncategorized row that is NOT part of the ai-apply request.
	f.create("/transactions", object{
		"type": "expense", "amount_cents": 900, "account_id": acc,
		"occurred_on": "2026-12-09", "remark": "老商户 · 消费",
	})
	f.create("/rules", object{
		"field": "merchant", "mode": "contains", "pattern": "老商户",
		"type": "expense", "category_id": 1, "priority": 200, "enabled": true,
	})
	f.create("/transactions", object{"type": "expense", "amount_cents": 1800, "account_id": acc, "occurred_on": "2026-12-10", "remark": "顺丰速运 · 寄件"})
	f.create("/transactions", object{"type": "expense", "amount_cents": 2200, "account_id": acc, "occurred_on": "2026-12-11", "remark": "顺丰速运 · 取件"})
	f.create("/transactions", object{"type": "expense", "amount_cents": 1600, "account_id": acc, "occurred_on": "2026-12-12", "remark": "瑞幸咖啡 · 拿铁"})

	// Local analysis with allow_create_category=true should propose both.
	res := f.request("POST", "/ai/analyze-rules", object{"use_ai": false, "allow_create_category": true}, 200, "")
	eq(t, res["source"], "local")
	eq(t, res["uncategorized_count"], 4)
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

	// Verify submitted transactions are categorized while unrelated legacy row matched only by old rule stays uncategorized.
	txs := rows(f.get("/transactions?page=1&page_size=20"))
	for _, raw := range txs {
		tx := raw.(object)
		if tx["remark"] == "老商户 · 消费" {
			if tx["category_id"] != nil {
				t.Fatalf("expected unrelated legacy transaction to stay uncategorized, got %v", tx)
			}
			continue
		}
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

func TestAIDisabledBlocksAllAIEndpoints(t *testing.T) {
	stubPublicDNS(t)
	f := setup(t)
	f.create("/ai/providers", object{
		"name": "blocked-provider", "model": "mock-model", "api_key": "secret-key",
		"base_url": "https://example.invalid/v1", "is_default": true, "allow_data_upload": true,
	})
	old := http.DefaultTransport
	defer func() { http.DefaultTransport = old }()
	http.DefaultTransport = transport(func(r *http.Request) (*http.Response, error) {
		t.Fatalf("unexpected external AI request while ai_enabled=false: %s %s", r.Method, r.URL.String())
		return nil, nil
	})
	prefs := f.get("/auth/preferences")
	prefs["ai_enabled"] = false
	f.request("PUT", "/auth/preferences", prefs, 200, "")

	f.request("POST", "/ai/analyze-rules", object{"use_ai": true, "allow_create_category": true}, 403, "")
	f.request("POST", "/ai/shopping", object{"confirmed": true, "provider_id": 1, "base_url": "https://example.invalid/v1", "model": "mock-model"}, 403, "")

	cls := f.request("POST", "/ai/classify-categories", object{
		"type": "expense", "items": []object{{"row_key": "r1", "text": "瑞幸咖啡"}},
	}, 200, "")
	eq(t, cls["available"], false)
	eq(t, cls["message"], "AI 功能已关闭")

	quick := f.request("POST", "/ai/quick-entry", object{"text": "昨天午饭28元"}, 200, "")
	eq(t, quick["source"], "local")

	intent := f.request("POST", "/ai/insight-intent", object{"question": "上个月外卖花了多少钱", "use_ai": true}, 200, "")
	eq(t, intent["source"], "local")
}
