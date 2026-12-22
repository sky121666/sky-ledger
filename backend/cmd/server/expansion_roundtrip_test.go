package main

import (
	"bytes"
	"testing"
)

func TestExpansionRoundtripFamilyLedger(t *testing.T) {
	s := setupBooks(t)
	id, f := s.createBook("family")
	invite := f.create("/books/invites", object{"name": "家人", "role": "viewer"})
	joined := s.as("", "", "").request("POST", "/books/join", object{"code": invite["code"]}, 200, "")
	member := s.as(id, Str(joined["token"]), JSON(joined["user"].(object)["id"]))

	pay := expansionPurchase(f)
	rollover := expansionPlans(f)
	bill := expansionReconcile(f)
	deleted := tx("expense", 321, "2024-03-01")
	deleted["external_ref"] = "LATER"
	f.create("/transactions", deleted)
	f.request("DELETE", "/transactions/4", nil, 200, "")
	checkExpansionAmounts(f, 4200, 2800)
	snap := f.get("/backup/export")
	eq(t, snap["book_id"], id)
	data := snap["data"].(object)
	tables := map[string]int{
		"accounts": 2, "account_logs": 5, "transactions": 3, "requests": 1,
		"category_rules": 1, "card_settings": 1, "transaction_files": 1, "transaction_splits": 2,
		"budgets": 4, "budget_rollovers": 1, "savings_goals": 1, "savings_entries": 1, "subscriptions": 1,
		"share_plans": 1, "share_receipts": 1, "bank_reports": 1, "bank_links": 3, "transaction_history": 9,
	}
	for name, n := range tables {
		if got, ok := data[name].([]any); !ok || len(got) != n {
			t.Fatalf("export %s: got %d rows, want %d", name, len(got), n)
		}
	}
	for _, private := range []string{"users", "auth_sessions", "books", "book_members", "remote_backup_config"} {
		if _, ok := data[private]; ok {
			t.Fatalf("private table exported: %s", private)
		}
	}
	f.request("POST", "/backup/clear-data", object{}, 200, "")
	empty := f.get("/backup/export")["data"].(object)
	for name := range tables {
		eq(t, empty[name], []any{})
	}
	eq(t, member.get("/transactions")["total"], 0)
	counts := f.request("POST", "/backup/restore", snap, 200, "")["counts"].(object)
	for name, rows := range data {
		eq(t, counts[name], len(rows.([]any)))
	}
	eq(t, f.get("/backup/export")["data"], data)
	checkExpansionAmounts(f, 4200, 2800)
	eq(t, member.get("/transactions")["expense_cents"], 7000)
	eq(t, rows(f.get(expansionGoals))[0].(object)["saved_cents"], 1200)
	eq(t, rows(f.get(expansionSubs))[0].(object)["amount_cents"], 1600)
	eq(t, f.get("/budgets?month=2024-03")["monthly"].(object)["limit_cents"], 13000)
	getFile := filesRequest{method: "GET", path: filesURL + "/1"}
	if !bytes.Equal(getFile.expect(f, 200).Body.Bytes(), filesPNG(t, 37)) {
		t.Fatal("receipt bytes changed")
	}
	state := f.get(sharingPath)
	eq(t, f.request("POST", receivePath, pay, 200, "first-part"), state)
	f.request("POST", expansionRollover, rollover, 409, "")
	f.request("POST", "/bank/confirm", bill, 409, "")
	reverse := sharingBody(state, object{"confirmed": true, "refund_id": 3})
	f.request("POST", sharingPath+"/reverse", reverse, 409, "")
	eq(t, f.get("/backup/export")["data"], data)

	// Releasing only the receipt allows reversal. Recompute the remaining
	// split from the original 6001/3999 and the first 1001-cent refund.
	f.request("POST", "/bank/reports/1/unlink", object{"transaction_id": 3}, 200, "")
	next := f.request("POST", sharingPath+"/reverse", reverse, 200, "")
	eq(t, next["plan"].(object)["remaining_cents"], 4000)
	checkExpansionAmounts(f, 5400, 3599)
	trash := f.get(trashPath)
	eq(t, rows(trash)[0].(object)["action"], "undo")
	f.request("POST", "/transactions/3/restore", historyBody(t, trash, 0, "restore"), 409, "")
	replacement := f.create("/transactions", deleted)
	if objID(replacement) <= 4 {
		t.Fatalf("reused a deleted ID: %v", replacement["id"])
	}
	f.request("POST", "/transactions/4/restore", historyBody(t, trash, 1, "restore"), 409, "")

	// The attempted replacement predates the new purchase and the reversal.
	// All rows satisfy SQL constraints, but one split is a cent short.
	before := f.get("/backup/export")
	bad := Decode(JSON(snap))
	bad["data"].(object)["transaction_splits"].([]any)[0].(object)["amount_cents"] = 6000
	f.request("POST", "/backup/restore", bad, 400, "")
	eq(t, f.get("/backup/export")["data"], before["data"])
	eq(t, member.get("/auth/profile"), joined["user"])
	eq(t, member.get("/transactions")["expense_cents"], 9320)
	member.request("POST", "/backup/restore", snap, 403, "")
	eq(t, f.get("/auth/profile")["username"], "Owner")
	eq(t, s.get("/transactions")["total"], 0)
	f.request("POST", "/backup/restore", before, 200, "")
	eq(t, f.get("/backup/export")["data"], before["data"])
}

func TestExpansionRoundtripReconciledHistory(t *testing.T) {
	f := setup(t)
	f.account("bank", 10000)
	entry := tx("expense", 1250, "2026-12-10")
	f.create("/transactions", entry)
	entry["external_ref"] = "BANK-1250"
	f.request("PUT", "/transactions/1", entry, 200, "")
	bill := bankRequestFor(bankCSVHead+"2026-12-10,支出,12.50,备注,BANK-1250", 8750)
	previewBank(f, bill, 1)
	f.request("POST", "/bank/confirm", bill, 200, "")
	snap := f.get("/backup/export")
	f.request("POST", "/backup/clear-data", object{}, 200, "")
	f.request("POST", "/backup/restore", snap, 200, "")

	// The earlier version has an empty reference. Applying it would erase
	// the reconciled order number even though an ordinary edit cannot.
	body := historyBody(t, f.get(historyPath), 0, "rollback")
	f.request("POST", "/transactions/1/rollback", body, 409, "")
	eq(t, f.get("/backup/export")["data"], snap["data"])
	f.request("POST", "/bank/reports/1/unlink", object{"transaction_id": 1}, 200, "")
	body = historyBody(t, f.get(historyPath), 0, "rollback")
	rolled := f.request("POST", "/transactions/1/rollback", body, 200, "")
	eq(t, rolled["external_ref"], "")
	eq(t, rows(f.get("/accounts"))[0].(object)["balance_cents"], 8750)
}

func TestExpansionRoundtripConsumedBankPreview(t *testing.T) {
	f := setup(t)
	f.account("bank", 10000)
	before := f.get("/backup/export")
	bill := bankRequestFor(bankCSVHead+"2026-12-10,支出,12.50,备注,BANK-1250", 8750)
	previewBank(f, bill, "create")
	eq(t, f.request("POST", "/bank/confirm", bill, 200, "")["imported"], 1)
	f.request("POST", "/bank/confirm", bill, 409, "")

	// A delayed retry must not silently post the charge again after the
	// owner has replaced the ledger with the pre-import backup.
	f.request("POST", "/backup/restore", before, 200, "")
	f.request("POST", "/bank/confirm", bill, 409, "")
	eq(t, f.get("/backup/export")["data"], before["data"])
	previewBank(f, bill, "create")
	eq(t, f.request("POST", "/bank/confirm", bill, 200, "")["imported"], 1)
	eq(t, rows(f.get("/accounts"))[0].(object)["balance_cents"], 8750)
}

func TestExpansionRoundtripBookScopedApprovals(t *testing.T) {
	s := setupBooks(t)
	_, a := s.createBook("family")
	_, b := s.createBook("work")
	for _, f := range []*fixture{a, b} {
		f.account("bank", 10000)
		entry := tx("expense", 1200, "2024-02-01")
		entry["remark"], entry["external_ref"] = "文具店", "SAME-ORDER"
		eq(t, f.create("/transactions", entry)["id"], 1)
		expansionRule(f)
		eq(t, f.create("/transactions", tx("expense", 300, "2024-02-02"))["id"], 2)
		f.request("DELETE", "/transactions/2", nil, 200, "")
		f.request("PUT", "/budgets/monthly", object{"month": "2024-02", "limit_cents": 5000}, 200, "")
	}
	source := a.get("/backup/export")
	target := b.get("/backup/export")
	b.request("POST", "/backup/restore", source, 400, "")
	a.request("POST", "/backup/restore", target, 400, "")

	// Each action uses the target's IDs and current version, swapping only
	// the preview token. Both books even have the same external order number.
	trash := historyBody(t, b.get(trashPath), 0, "restore")
	trash["preview_token"] = historyBody(t, a.get(trashPath), 0, "restore")["preview_token"]
	b.request("POST", "/transactions/2/restore", trash, 409, "")
	rule := rows(b.get("/rules/preview"))[0].(object)
	item := object{"id": rule["id"], "base_updated_at": rule["updated_at"],
		"preview_token": rows(a.get("/rules/preview"))[0].(object)["preview_token"]}
	apply := object{"confirm": true, "items": []object{item}}
	b.request("POST", "/rules/apply", apply, 409, "")
	const preview = expansionRollover + "?month=2024-02"
	roll := object{"month": "2024-02", "budget_ids": []int{1}, "confirm": true, "preview_token": a.get(preview)["preview_token"]}
	b.request("POST", expansionRollover, roll, 409, "")

	// Use a later statement period so even server-generated transaction
	// timestamps are absent from the bank preview for both accounts.
	bill := bankRequestFor(bankCSVHead+"2026-12-10,支出,1.00,文具店,SHARED", 8700)
	previewBank(a, bill, "create")
	b.request("POST", "/bank/confirm", bill, 409, "")
	eq(t, b.get("/backup/export")["data"], target["data"])

	previewBank(b, bill, "create")
	report := b.request("POST", "/bank/confirm", bill, 200, "")
	eq(t, report["imported"], 1)
	eq(t, report["difference_cents"], 0)
	eq(t, bankRow(report, 0)["category_id"], 1)
	roll["preview_token"] = b.get(preview)["preview_token"]
	eq(t, b.request("POST", expansionRollover, roll, 200, "")["applied"], 1)
	item["preview_token"] = rule["preview_token"]
	eq(t, b.request("POST", "/rules/apply", apply, 200, "")["updated"], 1)
	eq(t, b.get(historyPath)["current"].(object)["category_id"], 1)
	trash = historyBody(t, b.get(trashPath), 0, "restore")
	eq(t, b.request("POST", "/transactions/2/restore", trash, 200, "")["id"], 2)
	b.request("POST", "/transactions/2/restore", trash, 409, "")
	eq(t, rows(b.get("/accounts"))[0].(object)["balance_cents"], 8400)
	snap := b.get("/backup/export")
	b.request("POST", "/backup/restore", snap, 200, "")
	eq(t, b.get("/backup/export")["data"], snap["data"])
	eq(t, a.get("/backup/export")["data"], source["data"])
}
