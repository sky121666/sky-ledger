package main

import (
	"encoding/json"
	"strings"
	"testing"

	"sky-ledger/internal/platform/db"
)

const archiveFloor int64 = 9007199254740993

func archiveWithHistory(t *testing.T) (*fixture, object) {
	t.Helper()
	f := setup(t)
	f.account("credit", 500)
	f.request("PUT", "/liabilities/cards/1", object{
		"version": 0, "statement_day": 8, "due_day": 20, "minimum_bps": 1000,
		"minimum_floor_cents": archiveFloor, "opening_cents": 500,
	}, 200, "")
	f.create("/transactions", tx("expense", 1250, "2026-02-13"))
	f.request("PUT", "/transactions/1", tx("expense", 1380, "2026-02-14"), 200, "")
	f.create("/transactions", tx("expense", 700, "2026-02-15"))
	f.request("DELETE", "/transactions/2", nil, 200, "")
	snap := f.get("/backup/export")
	eq(t, snap["book_id"], "main")
	data := snap["data"].(object)
	eq(t, len(data["transaction_history"].([]any)), 4)
	eq(t, data["card_settings"].([]any)[0].(object)["minimum_floor_cents"], archiveFloor)
	return f, snap
}

func removeV8ArchiveFields(snap object) {
	delete(snap, "book_id")
	for _, k := range db.BusinessTablesV8() {
		delete(snap["data"].(object), k)
	}
}

func TestArchiveRejectsHistoryWithStrippedTransactionKeys(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	accID := f.create("/accounts", object{"name": "现金", "type": "cash", "initial_balance_cents": 5000})["id"]
	f.create("/transactions", object{
		"type": "expense", "amount_cents": 500, "account_id": accID,
		"occurred_on": "2026-12-20", "remark": "旧备份账单", "client_key": "legacy-test",
	})
	mixed := f.get("/backup/export")
	before := f.get("/backup/export")["data"]
	row := mixed["data"].(object)["transactions"].([]any)[0].(object)
	delete(row, "client_key")
	delete(row, "external_ref")
	delete(row, "suspect_of_id")
	f.request("POST", "/backup/restore", mixed, 400, "")
	eq(t, f.get("/backup/export")["data"], before)
}

func TestArchiveV8RoundTripAndClearHistory(t *testing.T) {
	allowParallel(t)
	f, snap := archiveWithHistory(t)
	for _, k := range []string{"users", "auth_sessions", "books", "book_members", "remote_backup_config", "webhook_tokens", "sync_operations"} {
		if _, ok := snap["data"].(object)[k]; ok {
			t.Fatalf("private table exported: %s", k)
		}
	}
	f.request("POST", "/backup/clear-data", object{}, 200, "")
	empty := f.get("/backup/export")["data"].(object)
	for _, k := range db.BusinessTablesV8() {
		eq(t, empty[k], []any{})
	}
	counts := f.request("POST", "/backup/restore", snap, 200, "")["counts"].(object)
	for _, k := range db.BusinessTablesV8() {
		eq(t, counts[k], len(snap["data"].(object)[k].([]any)))
	}
	eq(t, f.get("/backup/export")["data"], snap["data"])
	eq(t, f.get("/liabilities/cards/1")["settings"].(object)["minimum_floor_cents"], archiveFloor)
	n := f.create("/transactions", tx("expense", 560, "2026-03-01"))
	id, err := n["id"].(json.Number).Int64()
	if err != nil || id <= 2 {
		t.Fatalf("reused a deleted transaction ID: %v", n["id"])
	}
	f.request("POST", "/backup/restore", snap, 200, "")
	eq(t, f.get("/backup/export")["data"], snap["data"])
	removeV8ArchiveFields(snap)
	delete(snap["data"].(object), "import_batches")
	counts = f.request("POST", "/backup/restore", snap, 200, "")["counts"].(object)
	restored := f.get("/backup/export")["data"].(object)
	for _, k := range db.BusinessTablesV8() {
		eq(t, counts[k], 0)
		eq(t, restored[k], []any{})
	}
	eq(t, restored["transactions"], snap["data"].(object)["transactions"])
	eq(t, f.get("/auth/profile")["username"], "Sky")
}

func TestArchiveRejectsInvalidExtensionAndRollsBack(t *testing.T) {
	allowParallel(t)
	f, snap := archiveWithHistory(t)
	// The attempted replacement must roll back even after deleting newer data
	// and inserting the first valid rows and all the original transactions.
	f.create("/transactions", tx("expense", 543, "2026-03-08"))
	before := f.get("/backup/export")["data"]
	for _, tc := range []struct {
		label  string
		mutate func(object, object, object)
	}{
		{"null scope", func(b, _, _ object) { b["book_id"] = nil }},
		{"null legacy row", func(_, d, _ object) { d["transactions"] = []any{nil} }},
		{"wrong book", func(b, _, _ object) { b["book_id"] = "elsewhere" }},
		{"private", func(_, d, _ object) { d["auth_sessions"] = []any{} }},
		{"SQL table", func(_, d, _ object) { d["users; delete from accounts"] = []any{} }},
		{"SQL column", func(_, _, row object) { delete(row, "minimum_bps"); row["minimum_bps) values(1);--"] = 1000 }},
		{"missing table", func(_, d, _ object) { delete(d, "accounts") }},
		{"null table", func(_, d, _ object) { d["transaction_history"] = nil }},
		{"null row", func(_, d, _ object) { d["card_settings"] = []any{nil} }},
		{"null integer", func(_, _, row object) { row["version"] = nil }},
		{"floating point", func(_, _, row object) { row["minimum_floor_cents"] = 12.5 }},
		{"text integer", func(_, _, row object) { row["minimum_bps"] = "1000" }},
		{"out of range", func(_, _, row object) { row["minimum_floor_cents"] = json.Number("9223372036854775808") }},
		{"missing account", func(_, _, row object) { row["id"] = 99999 }},
		{"SQL check", func(_, _, row object) { row["minimum_bps"] = -1 }},
		{"statement date", func(_, _, row object) { row["manual_statement_on"] = "2026-02-09" }},
		{"history snapshot", func(_, d, _ object) { d["transaction_history"].([]any)[0].(object)["after_json"] = "{}" }},
		{"duplicate ID", func(_, d, row object) { d["card_settings"] = []any{row, row} }},
		{"notification token", func(b, _, _ object) {
			b["notification_channels"] = []object{{"id": 1, "type": "webhook", "name": "n", "config": object{"webhook_url": "https://example.invalid/secret"}}}
		}},
	} {
		t.Run(tc.label, func(t *testing.T) {
			copy := Decode(JSON(snap))
			d := copy["data"].(object)
			tc.mutate(copy, d, d["card_settings"].([]any)[0].(object))
			child := *f
			child.t = t
			child.request("POST", "/backup/restore", copy, 400, "")
			eq(t, child.get("/backup/export")["data"], before)
		})
	}
}

func TestArchiveStandaloneHistoryBlocksDemo(t *testing.T) {
	allowParallel(t)
	f, snap := archiveWithHistory(t)
	f.request("POST", "/backup/clear-data", object{}, 200, "")
	empty := f.get("/backup/export")
	data := empty["data"].(object)
	history := snap["data"].(object)["transaction_history"].([]any)
	// Account and transaction may both be gone. A historical ID is still
	// reserved, and history alone is non-empty business data.
	data["transaction_history"] = history[2:]
	f.request("POST", "/backup/restore", empty, 200, "")
	f.request("POST", "/backup/seed-demo", object{}, 409, "")
	eq(t, f.get("/backup/export")["data"], data)
	f.request("POST", "/backup/clear-data", object{}, 200, "")
	if strings.Contains(JSON(f.get("/backup/export")), "claims_digest") {
		t.Fatal("cleared transaction history is still present")
	}
}

func TestArchiveNeverRedirectsSavedChannelCredentials(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	// Saving channel configuration and restoring it never initiates delivery.
	f.create("/notifications/channels", object{
		"type": "email", "name": "mail", "enabled": false, "events": []string{}, "schedule_hour": -1,
		"config": object{"smtp_host": "mail.example.invalid", "smtp_port": 465, "username": "owner",
			"password": "sample-mail-password", "use_tls": true, "to_addrs": "owner@example.invalid"},
	})
	f.create("/notifications/channels", object{
		"type": "bark", "name": "push", "enabled": false, "events": []string{}, "schedule_hour": -1,
		"config": object{"server_url": "https://push.example.invalid", "device_key": "sample-device-key"},
	})
	snap := f.get("/backup/export")
	for _, secret := range []string{"sample-mail-password", "sample-device-key"} {
		if strings.Contains(JSON(snap), secret) {
			t.Fatal("channel credential exposed")
		}
	}
	f.request("POST", "/backup/restore", snap, 200, "")
	for _, ch := range rows(f.get("/notifications/channels")) {
		eq(t, ch.(object)["has_secret"], true)
	}
	for key, value := range (object{"smtp_host": "other.example.invalid", "smtp_port": 587, "username": "other",
		"use_tls": false, "to_addrs": "other@example.invalid", "password": "supplied",
		"server_url": "https://other.invalid", "device_key": "injected", "allow_private_ip": true}) {
		bad := Decode(JSON(snap))
		index := 0
		if key == "server_url" || key == "device_key" {
			index = 1
		}
		bad["notification_channels"].([]any)[index].(object)["config"].(object)[key] = value
		f.request("POST", "/backup/restore", bad, 400, "")
		eq(t, f.get("/backup/export")["notification_channels"], snap["notification_channels"])
	}
}
