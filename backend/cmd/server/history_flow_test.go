package main

import (
	"fmt"
	"testing"
	"time"
)

const trashPath = "/transactions/trash"
const historyPath = "/transactions/1/history"

func historyBody(t *testing.T, data object, i int, action string) object {
	t.Helper()
	event := rows(data)[i].(object)
	source := event["before"].(object)
	if action == "rollback" {
		source = data["current"].(object)
	}
	return object{"confirm": action, "version_id": event["id"], "base_updated_at": source["updated_at"], "preview_token": event["preview_token"]}
}

func historyRace(f *fixture, path string, body object) {
	f.t.Helper()
	op := flowWrite{"POST", path, body}
	a, b := raceFlowWrites(f, op, op)
	if a.Code == 409 {
		a, b = b, a
	}
	if a.Code != 200 || b.Code != 409 {
		f.t.Fatalf("writes %d %s and %d %s", a.Code, a.Body, b.Code, b.Body)
	}
}

func TestHistoryRollbackRestoreAndReplay(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("cash", 10000)
	f.account("bank", 500)
	expense := tx("expense", 800, "2026-12-01")
	start := f.request("POST", "/transactions", expense, 201, "history-expense")
	f.request("POST", "/transactions", expense, 201, "history-expense")
	eq(t, f.get(historyPath)["total"], 1)
	transfer := tx("transfer", 1100, "2026-12-01")
	transfer["to_account_id"] = 2
	second := f.request("PUT", "/transactions/1", transfer, 200, "")
	h := f.get(historyPath)
	eq(t, h["total"], 2)
	u := rows(h)[0].(object)
	eq(t, u["before"], start)
	eq(t, u["after"], second)
	eq(t, u["changes"], []string{"type", "amount_cents", "to_account_id"})
	rollback := historyBody(t, h, 0, "rollback")
	f.request("POST", "/transactions/1/rollback", object{}, 400, "")
	f.request("POST", "/transactions/2/rollback", rollback, 409, "")
	historyRace(f, "/transactions/1/rollback", rollback)
	f.request("POST", "/transactions/1/rollback", rollback, 409, "")
	eq(t, rows(f.get("/accounts"))[1].(object)["balance_cents"], 500)
	checkFlowBalance(f, 9200, 5)
	h = f.get(historyPath)
	eq(t, h["total"], 3)
	eq(t, rows(h)[0].(object)["action"], "rollback")
	eq(t, h["current"].(object)["id"], start["id"])
	f.request("DELETE", "/transactions/1", nil, 200, "")
	checkFlowBalance(f, 10000, 6)
	f.request("GET", historyPath, nil, 404, "")
	d := f.get(trashPath)
	eq(t, d["total"], 1)
	item := rows(d)[0].(object)
	recorded, _ := time.Parse(time.RFC3339, Str(item["recorded_at"]))
	eq(t, item["expires_at"], recorded.AddDate(0, 0, 30).Format(time.RFC3339))
	restore := historyBody(t, d, 0, "restore")
	f.request("POST", "/transactions/1/purge", restore, 400, "")
	f.request("POST", "/transactions/2/restore", restore, 409, "")
	historyRace(f, "/transactions/1/restore", restore)
	checkFlowBalance(f, 9200, 7)
	f.request("POST", "/transactions/1/restore", restore, 409, "")
	eq(t, f.get(trashPath)["total"], 0)
	h = f.get(historyPath)
	eq(t, h["total"], 5)
	eq(t, h["current"].(object)["created_at"], start["created_at"])
	eq(t, h["current"].(object)["client_key"], "history-expense")
	eq(t, rows(h)[0].(object)["action"], "restore")
	f.request("DELETE", "/transactions/1", nil, 200, "")
	f.request("POST", "/transactions/1/restore", restore, 409, "")
	purge := historyBody(t, f.get(trashPath), 0, "purge")
	f.request("POST", "/transactions/1/purge", purge, 200, "")
	f.request("POST", "/transactions/1/purge", purge, 409, "")
	eq(t, f.get(trashPath)["total"], 0)
	checkFlowBalance(f, 10000, 8)
}

func TestHistoryBatchAndSync(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("bank", 10000)
	start := f.create("/transactions", tx("expense", 700, "2026-12-10"))
	req := object{"ids": []int{1}, "add_tags": []string{"日常"}, "base_versions": transactionVersions(f)}
	f.request("POST", "/transactions/batch-update", req, 200, "")
	h := f.get(historyPath)
	eq(t, rows(h)[0].(object)["before"], start)
	eq(t, rows(h)[0].(object)["changes"], []string{"tags"})
	stale := historyBody(t, h, 0, "rollback")
	op := object{"action": "update", "transaction_id": 1, "payload": tx("expense", 1200, "2026-12-11"), "op_id": "test-history", "base_updated_at": h["current"].(object)["updated_at"]}
	for range 2 {
		f.request("POST", "/transactions/sync", object{"operations": []object{op}}, 200, "")
	}
	f.request("POST", "/transactions/1/rollback", stale, 409, "")
	h = f.get(historyPath)
	eq(t, h["total"], 3)
	checkFlowBalance(f, 8800, 3)
	op = object{"action": "delete", "transaction_id": 1, "op_id": "history-delete", "base_updated_at": h["current"].(object)["updated_at"]}
	for range 2 {
		f.request("POST", "/transactions/sync", object{"operations": []object{op}}, 200, "")
	}
	eq(t, f.get(trashPath)["total"], 1)
	checkFlowBalance(f, 10000, 4)
}

func TestHistoryLinkedRefundAndBalanceRules(t *testing.T) {
	allowParallel(t)
	f, orig, refund := refundFixture(t)
	f.request("POST", "/transactions/1/delete-with-refunds", deleteDecision(orig, refund, "delete"), 200, "")
	trash := f.get(trashPath)
	eq(t, trash["total"], 2)
	income := historyBody(t, trash, 1, "restore")
	f.request("POST", "/transactions/2/restore", income, 409, "")
	checkFlowBalance(f, 50000, 4)
	f.request("POST", "/transactions/1/restore", historyBody(t, trash, 0, "restore"), 200, "")
	f.request("POST", "/transactions/2/restore", income, 200, "")
	checkFlowBalance(f, 43000, 6)
	f.request("DELETE", "/transactions/2", nil, 200, "")
	f.request("PUT", "/transactions/1", tx("expense", 1000, "2026-12-01"), 200, "")
	f.request("POST", "/transactions/2/restore", historyBody(t, f.get(trashPath), 0, "restore"), 400, "")
	checkFlowBalance(f, 49000, 9)
	f.request("PUT", "/transactions/1", tx("expense", 5000, "2026-12-01"), 200, "")
	body := historyBody(t, f.get(historyPath), 0, "rollback")
	in := tx("income", 3000, "2026-12-02")
	in["refund_of_id"] = 1
	f.create("/transactions", in)
	f.request("POST", "/transactions/1/rollback", body, 409, "")
	f.request("POST", "/transactions/1/rollback", historyBody(t, f.get(historyPath), 0, "rollback"), 400, "")
	checkFlowBalance(f, 48000, 12)
}

func TestHistoryImportOrderAndManualClaims(t *testing.T) {
	allowParallel(t)
	for _, kind := range []string{"manual", "edited", "undo"} {
		t.Run(kind, func(t *testing.T) {
			f := setup(t)
			f.account("cash", 10000)
			if kind == "manual" {
				f.create("/transactions", tx("expense", 1850, "2026-12-18"))
			}
			bill := wechatBill("零钱", "WX-HISTORY")
			previewCSV(f, bill)
			batch := f.request("POST", importPath, bill, 200, "")
			path := fmt.Sprintf("%s/%v", batchPath, batch["batch_id"])
			if kind == "edited" {
				in := tx("expense", 1850, "2026-12-18")
				in["external_ref"] = "UPDATED"
				f.request("PUT", "/transactions/1", in, 200, "")
			}
			if kind == "undo" {
				f.request("POST", path+"/undo", importUndoBody(f, path), 200, "")
				eq(t, rows(f.get(trashPath))[0].(object)["can_restore"], false)
			} else {
				f.request("DELETE", "/transactions/1", nil, 200, "")
			}
			restore := historyBody(t, f.get(trashPath), 0, "restore")
			newBill := object{"row_key": "WX-HISTORY", "dry_run": true}
			p := f.request("POST", path+"/restore", newBill, 200, "")
			newBill["preview_token"], newBill["dry_run"] = p["preview_token"], false
			f.request("POST", path+"/restore", newBill, 200, "")
			f.request("POST", "/transactions/1/restore", restore, 409, "")
			eq(t, f.get("/transactions")["total"], 1)
			eq(t, rows(f.get("/accounts"))[0].(object)["balance_cents"], 8150)
		})
	}
}

func TestHistoryMergeAndAuth(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("cash", 10000)
	a := f.create("/transactions", tx("expense", 2500, "2026-12-12"))
	b := f.create("/transactions", tx("expense", 2500, "2026-12-12"))
	f.request("POST", "/transactions/2/resolve-duplicate", object{"action": "merge", "base_updated_at": b["updated_at"], "original_updated_at": a["updated_at"]}, 200, "")
	eq(t, f.get(historyPath)["total"], 2)
	trash := f.get(trashPath)
	eq(t, rows(trash)[0].(object)["action"], "merge")
	body := historyBody(t, trash, 0, "restore")
	f.request("POST", "/transactions/2/restore", body, 409, "")
	checkFlowBalance(f, 7500, 3)
	f.token, f.cookie = "", nil
	f.request("GET", historyPath, nil, 401, "")
	f.request("GET", trashPath, nil, 401, "")
	f.request("POST", "/transactions/2/restore", body, 401, "")
}

func TestHistoryArchiveRulesAndSplits(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("cash", 10000)
	f.create("/transactions", tx("expense", 850, "2026-12-01"))
	f.create("/rules", object{"field": "description", "mode": "exact", "pattern": "备注", "type": "expense", "category_id": 1, "priority": 1, "enabled": true})
	edit := tx("expense", 1100, "2026-12-02")
	edit["category_id"] = 2
	f.request("PUT", "/transactions/1", edit, 200, "")
	body := historyBody(t, f.get(historyPath), 0, "rollback")
	result := f.request("POST", "/transactions/1/rollback", body, 200, "")
	eq(t, result["category_id"], nil)
	f.request("DELETE", "/transactions/1", nil, 200, "")
	trash := f.get(trashPath)
	snap := f.get("/backup/export")
	f.request("POST", "/backup/clear-data", object{}, 200, "")
	eq(t, f.get(trashPath)["total"], 0)
	f.request("POST", "/backup/restore", snap, 200, "")
	eq(t, f.get(trashPath), trash)
	result = f.request("POST", "/transactions/1/restore", historyBody(t, trash, 0, "restore"), 200, "")
	eq(t, result["category_id"], nil)
	eq(t, f.get(historyPath)["total"], 5)
	checkFlowBalance(f, 9150, 7)
	f.request("PUT", "/transactions/1/splits", object{"base_updated_at": result["updated_at"], "refund_versions": object{},
		"items": []object{{"amount_cents": 400, "category_id": 1}, {"amount_cents": 450, "category_id": 2}}}, 200, "")
	h := f.get(historyPath)
	eq(t, h["total"], 6)
	for i, item := range rows(h) {
		if item.(object)["action"] == "rollback" {
			f.request("POST", "/transactions/1/rollback", historyBody(t, h, i, "rollback"), 409, "")
		}
	}
	f.request("DELETE", "/transactions/1", nil, 409, "")
	eq(t, f.get(historyPath), h)
	checkFlowBalance(f, 9150, 7)
	backup := f.get("/backup/export")
	f.request("POST", "/backup/restore", backup, 200, "")
	eq(t, f.get(historyPath), h)
	backup["data"].(object)["transaction_history"].([]any)[0].(object)["after_json"] = "null"
	f.request("POST", "/backup/restore", backup, 400, "")
	eq(t, f.get(historyPath), h)
}

func TestHistoryMemberAccess(t *testing.T) {
	allowParallel(t)
	s := setupBooks(t)
	id, f := s.createBook("family")
	f.account("cash", 10000)
	f.create("/transactions", tx("expense", 1300, "2026-12-01"))
	f.request("PUT", "/transactions/1", tx("expense", 1250, "2026-12-01"), 200, "")
	rollback := historyBody(t, f.get(historyPath), 0, "rollback")
	f.create("/transactions", tx("expense", 800, "2026-12-02"))
	f.request("DELETE", "/transactions/2", nil, 200, "")
	trash := f.get(trashPath)
	for _, role := range []string{"viewer", "editor"} {
		invite := f.create("/books/invites", object{"name": "测试" + role, "role": role})
		joined := s.as("", "", "").request("POST", "/books/join", object{"code": invite["code"]}, 200, "")
		member := s.as(id, Str(joined["token"]), JSON(joined["user"].(object)["id"]))
		member.request("GET", historyPath, nil, 403, "")
		member.request("GET", trashPath, nil, 403, "")
		member.request("POST", "/transactions/1/rollback", rollback, 403, "")
		for _, op := range []string{"restore", "purge"} {
			member.request("POST", "/transactions/2/"+op, historyBody(t, trash, 0, op), 403, "")
		}
	}
	eq(t, f.get(trashPath), trash)
	checkFlowBalance(f, 8750, 5)
}

func TestHistoryRestoreManualBeforeBatch(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("cash", 10000)
	f.create("/transactions", tx("expense", 1850, "2026-12-18"))
	bill := wechatBill("零钱", "MANUAL-RESTORE")
	eq(t, csvRow(previewCSV(f, bill), 0)["status"], "duplicate")
	batch := f.request("POST", importPath, bill, 200, "")
	path := fmt.Sprintf("%s/%v", batchPath, batch["batch_id"])
	f.request("DELETE", "/transactions/1", nil, 200, "")
	retry := object{"row_key": "MANUAL-RESTORE", "dry_run": true}
	preview := f.request("POST", path+"/restore", retry, 200, "")
	retry["preview_token"], retry["dry_run"] = preview["preview_token"], false
	f.request("POST", "/transactions/1/restore", historyBody(t, f.get(trashPath), 0, "restore"), 200, "")
	eq(t, csvRow(f.get(path), 0)["can_restore"], false)
	f.request("POST", path+"/restore", retry, 409, "")
	eq(t, csvRow(previewCSV(f, bill), 0)["status"], "existing")
	checkFlowBalance(f, 8150, 3)
}

func TestHistoryConcurrentManualAndBatch(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("cash", 10000)
	f.create("/transactions", tx("expense", 1850, "2026-12-18"))
	bill := wechatBill("零钱", "MANUAL-RACE")
	previewCSV(f, bill)
	batch := f.request("POST", importPath, bill, 200, "")
	path := fmt.Sprintf("%s/%v/restore", batchPath, batch["batch_id"])
	f.request("DELETE", "/transactions/1", nil, 200, "")
	req := object{"row_key": "MANUAL-RACE", "dry_run": true}
	preview := f.request("POST", path, req, 200, "")
	req["preview_token"], req["dry_run"] = preview["preview_token"], false
	restore := historyBody(t, f.get(trashPath), 0, "restore")
	a, b := raceFlowWrites(f, flowWrite{"POST", path, req}, flowWrite{"POST", "/transactions/1/restore", restore})
	if a.Code == 409 {
		a, b = b, a
	}
	if a.Code != 200 || b.Code != 409 {
		t.Fatalf("expected one winner, got %d %s, %d %s", a.Code, a.Body, b.Code, b.Body)
	}
	f.request("POST", path, req, 409, "")
	f.request("POST", "/transactions/1/restore", restore, 409, "")
	eq(t, f.get("/transactions")["total"], 1)
	checkFlowBalance(f, 8150, 3)
}

func TestHistoryRestoreOldExternalRef(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("cash", 10000)
	original := tx("expense", 1850, "2026-12-18")
	original["external_source"], original["external_ref"] = "custom", "TX-1"
	f.create("/transactions", original)
	correction := tx("expense", 1850, "2026-12-18")
	correction["external_source"], correction["external_ref"] = "custom", "TX-2"
	f.request("PUT", "/transactions/1", correction, 200, "")
	f.request("DELETE", "/transactions/1", nil, 200, "")
	restore := historyBody(t, f.get(trashPath), 0, "restore")
	f.create("/transactions", original)
	f.request("POST", "/transactions/1/restore", restore, 409, "")
	eq(t, f.get("/transactions")["total"], 1)
	checkFlowBalance(f, 8150, 5)
}
