package main

import (
	"fmt"
	"strings"
	"testing"
	"time"
)

func TestRecurringResumeConfirmationBoundToBook(t *testing.T) {
	allowParallel(t)
	s := setupBooks(t)
	_, a := s.createBook("family")
	_, b := s.createBook("work")
	today := time.Now().Format(time.DateOnly)
	for _, f := range []*fixture{s.fixture, a, b} {
		f.account("bank", 10000)
		rule := tx("expense", 1850, today)
		rule["name"], rule["frequency"], rule["next_run_on"], rule["auto_enabled"] = "早餐", "daily", today, false
		eq(t, f.create("/recurring", rule)["id"], 1)
	}
	const path = "/recurring/1/resume"
	preview := func(f *fixture) any { return f.get(path + "-preview")["preview_token"] }
	main := preview(s.fixture)
	eq(t, preview(s.as("main", s.token, "1")), main)
	body := object{"preview_token": preview(a), "dates": []string{today}}
	b.request("POST", path, body, 409, "")
	s.request("POST", path, body, 409, "")
	for _, f := range []*fixture{s.fixture, a, b} {
		eq(t, f.get("/transactions")["total"], 0)
		eq(t, f.get("/accounts/logs")["total"], 0)
		eq(t, rows(f.get("/accounts"))[0].(object)["balance_cents"], 10000)
		eq(t, rows(f.get("/recurring"))[0].(object)["auto_enabled"], false)
	}
	body["preview_token"] = preview(b)
	eq(t, b.request("POST", path, body, 200, "")["executed"], 1)
	checkFlowBalance(b, 8150, 1)
	b.request("POST", path, body, 409, "")
}

func TestImportUndoConfirmationBoundToBook(t *testing.T) {
	allowParallel(t)
	s := setupBooks(t)
	_, a := s.createBook("family")
	_, b := s.createBook("work")
	for _, f := range []*fixture{a, b} {
		f.account("bank", 10000)
		bill := wechatBill("零钱", "WX1")
		previewCSV(f, bill)
		eq(t, f.request("POST", importPath, bill, 200, "")["batch_id"], 1)
	}
	const path = batchPath + "/1"
	b.request("POST", path+"/undo", importUndoBody(a, path), 409, "")
	for _, f := range []*fixture{a, b} {
		eq(t, f.get(path)["undone"], 0)
		checkFlowBalance(f, 8150, 1)
	}
	eq(t, b.request("POST", path+"/undo", importUndoBody(b, path), 200, "")["undone"], 1)
	checkFlowBalance(b, 10000, 2)
}

func TestImportUndoBankConfirmation(t *testing.T) {
	allowParallel(t)
	for _, mode := range []string{"partial", "released", "connected"} {
		t.Run(mode, func(t *testing.T) {
			f := setup(t)
			f.account("bank", 10000)
			bill := wechatBill("零钱", "WX1", "WX2")
			balance := 6300
			if mode != "connected" {
				bill["csv_content"] = strings.Replace(Str(bill["csv_content"]), "18.50,零钱,支付成功,WX2", "12.00,零钱,支付成功,WX2", 1)
				balance = 6950
			}
			previewCSV(f, bill)
			imported := f.request("POST", importPath, bill, 200, "")
			eq(t, imported["imported"], 2)
			path := fmt.Sprintf("%s/%v", batchPath, imported["batch_id"])
			before := f.get(path)
			id := csvRow(before, 0)["transaction_id"]
			b := bankRequestFor(bankCSVHead+"2026-12-18,支出,18.50,微信支付,WX1", balance)
			previewBank(f, b, id)
			report := f.request("POST", "/bank/confirm", b, 200, "")
			linked := f.get(path)
			eq(t, csvRow(linked, 0)["can_undo"], false)
			reason := Str(csvRow(linked, 0)["current_reason"])
			if !strings.Contains(reason, fmt.Sprintf("银行对账记录 #%v", report["id"])) {
				t.Fatalf("missing active report in blocked row: %q", reason)
			}
			eq(t, csvRow(linked, 1)["can_undo"], mode != "connected")
			undo := func(snapshot object, want int) object {
				t.Helper()
				return f.request("POST", path+"/undo", object{"undo_token": snapshot["undo_token"]}, want, "")
			}
			undo(before, 409)
			eq(t, f.get(path)["undone"], 0)
			checkFlowBalance(f, balance, 2)
			remaining := 2
			if mode != "released" {
				if mode == "partial" {
					remaining = 1
					balance = 8150
				}
				res := undo(linked, 200)
				eq(t, res["skipped"], remaining)
				eq(t, res["undone"], 2-remaining)
				eq(t, strings.Contains(Str(res["errors"].([]any)[0]), reason), true)
				eq(t, f.get("/transactions")["total"], remaining)
				checkFlowBalance(f, balance, 4-remaining)
			}
			blocked := f.get(path)
			f.request("POST", fmt.Sprintf("/bank/reports/%v/unlink", report["id"]), object{"transaction_id": id}, 200, "")
			undo(blocked, 409)
			// A link followed by a release must not revive the initial confirmation.
			undo(before, 409)
			released := f.get(path)
			eq(t, csvRow(released, 0)["can_undo"], true)
			eq(t, undo(released, 200)["undone"], remaining)
			eq(t, f.get(path)["undone"], 2)
			eq(t, f.get("/transactions")["total"], 0)
			checkFlowBalance(f, 10000, 4)
		})
	}
}
