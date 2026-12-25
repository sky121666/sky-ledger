package main

import (
	"strings"
	"testing"
)

func TestBackupProviderEmptyPlaceholder(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.create("/ai/providers", object{
		"name": "备份测试", "base_url": "https://model.invalid", "model": "fixture", "api_key": "fixture-local-key",
	})
	archive := f.get("/backup/export")
	if strings.Contains(JSON(archive), "fixture-local-key") {
		t.Fatal("provider secret in archive")
	}
	provider := archive["data"].(object)["providers"].([]any)[0].(object)
	delete(archive, "notification_channels")
	f.create("/notifications/channels", object{
		"name": "本地通道", "type": "dingtalk", "enabled": false, "events": []string{}, "schedule_hour": -1,
		"config": object{"webhook_url": "https://example.invalid/local-only"},
	})
	f.account("cash", 123)
	for _, invalid := range []any{nil, " ", "supplied", false} {
		provider["api_key"] = invalid
		f.request("POST", "/backup/restore", archive, 400, "")
		eq(t, rows(f.get("/accounts"))[0].(object)["balance_cents"], 123)
	}

	// Legacy writers may include an explicit redaction instead of omitting the key.
	provider["api_key"] = ""
	legacy := f.request("POST", "/backup/restore", archive, 200, "")
	eq(t, len(rows(f.get("/accounts"))), 0)
	eq(t, rows(f.get("/ai/providers"))[0].(object)["has_api_key"], true)
	eq(t, legacy["counts"].(object)["notification_channels"], 1)
	eq(t, rows(f.get("/notifications/channels"))[0].(object)["has_secret"], true)
	provider["base_url"] = "https://another.invalid"
	archive["notification_channels"] = []any{}
	empty := f.request("POST", "/backup/restore", archive, 200, "")
	eq(t, rows(f.get("/ai/providers"))[0].(object)["has_api_key"], false)
	eq(t, empty["counts"].(object)["notification_channels"], 0)
	eq(t, len(rows(f.get("/notifications/channels"))), 0)
}

func TestBackupRestoreOnlyResetsSelectedBookSync(t *testing.T) {
	allowParallel(t)
	s := setupBooks(t)
	id, family := s.createBook("family")
	s.account("bank", 5000)
	family.account("cash", 10000)
	receipt := family.request("POST", shopPath, shoppingPayload(), 201, "family-purchase")
	family.request("PUT", "/inventory/items/1/image", object{"image_base64": receiptPNG}, 200, "")
	raw := csvBackupRequest(family, "GET", "export", nil)
	saved := Decode(string(raw))
	eq(t, saved["book_id"], id)

	// Both books use the same operation ID. A changed payload observes whether
	// the original sync result still exists, even though it isn't in the export.
	syncExpense := func(f *fixture, cents int64, status string) {
		t.Helper()
		body := object{"operations": []object{{
			"op_id": "shared-op", "action": "create", "client_key": "shared-entry",
			"payload": tx("expense", cents, "2026-03-03"),
		}}}
		result := f.request("POST", "/transactions/sync", body, 200, "")
		eq(t, result["results"].([]any)[0].(object)["status"], status)
	}
	syncExpense(s.fixture, 101, "applied")
	syncExpense(family, 202, "applied")
	mainBefore := s.get("/backup/export")
	familyBefore := family.get("/backup/export")
	s.request("POST", "/backup/restore", saved, 400, "")
	bad := Decode(string(raw))
	bad["images"].([]any)[0].(object)["item_id"] = 99999
	family.request("POST", "/backup/restore", bad, 400, "")
	syncExpense(family, 303, "conflict")
	eq(t, family.get("/backup/export")["data"], familyBefore["data"])
	eq(t, family.get("/backup/export")["images"], familyBefore["images"])

	result := Decode(string(csvBackupRequest(family, "POST", "restore", raw)))
	counts := result["counts"].(object)
	for name, n := range map[string]int{"transactions": 1, "shopping_receipts": 1, "transaction_splits": 2, "batches": 2, "inventory_images": 1} {
		eq(t, counts[name], n)
	}
	again := family.get("/backup/export")
	eq(t, again["data"], saved["data"])
	eq(t, again["images"], saved["images"])
	replay := family.request("POST", shopPath, shoppingPayload(), 201, "family-purchase")
	eq(t, replay["replayed"], true)
	eq(t, replay["transaction_id"], receipt["transaction_id"])
	syncExpense(family, 303, "applied")
	eq(t, rows(family.get("/accounts"))[0].(object)["balance_cents"], 8797)
	syncExpense(s.fixture, 303, "conflict")
	eq(t, s.get("/backup/export")["data"], mainBefore["data"])
}
