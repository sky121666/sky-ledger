package main

import "testing"

func populateArchiveCollections(f *fixture) {
	f.t.Helper()
	f.create("/notifications/channels", object{
		"type": "dingtalk", "name": "fixture", "enabled": true, "events": []string{}, "schedule_hour": -1,
		"config": object{"webhook_url": "https://example.invalid/fixture"},
	})
	f.request("PUT", "/inventory/items/1/image", object{"image_base64": receiptPNG}, 200, "")
	expense := tx("expense", 1500, "2026-12-01")
	f.create("/transactions", expense)
	ignoreAuditRule(f, f.create("/transactions", expense))
	current := f.get("/backup/export")
	for _, field := range []string{"notification_channels", "images", "duplicate_ignore_rules"} {
		eq(f.t, len(current[field].([]any)), 1)
	}
	eq(f.t, rows(f.get("/notifications/channels"))[0].(object)["enabled"], true)
}

func TestArchiveEmptyCollectionsReplaceLocalRows(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("cash", 100000)
	f.create("/inventory/items", object{"name": "牛奶"})
	empty := f.get("/backup/export")
	for _, field := range []string{"notification_channels", "images", "duplicate_ignore_rules"} {
		if JSON(empty[field]) != "[]" {
			t.Errorf("empty export should contain %s: []", field)
		}
	}

	populateArchiveCollections(f)
	counts := f.request("POST", "/backup/restore", empty, 200, "")["counts"].(object)
	eq(t, len(rows(f.get("/notifications/channels"))), 0)
	eq(t, len(rows(f.get(auditRules))), 0)
	eq(t, f.get("/backup/export")["images"], []any{})
	for _, table := range []string{"notification_channels", "inventory_images", "duplicate_ignore_rules"} {
		eq(t, counts[table], 0)
	}
}

func TestArchiveLegacyMissingCollectionsAndInvalidNull(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.create("/inventory/items", object{"name": "牛奶"})
	legacy := f.get("/backup/export")
	f.account("cash", 100000)
	populateArchiveCollections(f)
	before := rows(f.get("/notifications/channels"))
	for _, field := range []string{"notification_channels", "images", "duplicate_ignore_rules"} {
		legacy[field] = nil
		f.request("POST", "/backup/restore", legacy, 400, "")
		eq(t, len(rows(f.get("/accounts"))), 1)
		eq(t, rows(f.get("/notifications/channels")), before)
		eq(t, len(rows(f.get(auditRules))), 1)
		eq(t, len(f.get("/backup/export")["images"].([]any)), 1)
		delete(legacy, field)
	}
	counts := f.request("POST", "/backup/restore", legacy, 200, "")["counts"].(object)
	eq(t, len(rows(f.get("/accounts"))), 0)
	eq(t, rows(f.get("/notifications/channels")), before)
	eq(t, len(rows(f.get(auditRules))), 0)
	eq(t, f.get("/backup/export")["images"], []any{})
	eq(t, counts["notification_channels"], 1)
	eq(t, counts["inventory_images"], 0)
	eq(t, counts["duplicate_ignore_rules"], 0)
}
