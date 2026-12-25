package main

import (
	"fmt"
	"testing"
)

func refundFixture(t *testing.T) (*fixture, object, object) {
	t.Helper()
	f := setup(t)
	f.account("bank", 50000)
	expense := tx("expense", 10000, "2026-12-01")
	expense["category_id"] = 1
	orig := f.create("/transactions", expense)
	refund := tx("income", 3000, "2026-12-02")
	refund["refund_of_id"] = orig["id"]
	return f, orig, f.create("/transactions", refund)
}

func deleteDecision(orig, refund object, action string) object {
	return object{
		"action":          action,
		"base_updated_at": orig["updated_at"],
		"refund_versions": object{fmt.Sprint(refund["id"]): refund["updated_at"]},
	}
}

func TestNoImplicitRefundDetachment(t *testing.T) {
	allowParallel(t)
	f, orig, refund := refundFixture(t)
	preview := f.get("/transactions/1/delete-preview")
	eq(t, preview["transaction"].(object)["refunded_cents"], 3000)
	eq(t, preview["refunds"], []object{refund})
	f.request("DELETE", "/transactions/1", nil, 409, "")
	for i, force := range []bool{false, true} {
		result := f.request("POST", "/transactions/sync", object{
			"operations": []object{{"action": "delete", "op_id": fmt.Sprintf("sync-delete-%d", i), "force": force, "transaction_id": 1, "base_updated_at": orig["updated_at"]}},
		}, 200, "")
		res := result["results"].([]any)[0].(object)
		eq(t, res["status"], "conflict")
		eq(t, res["server_transaction"].(object)["refunded_cents"], 3000)
	}
	f.create("/transactions", tx("income", 1500, "2026-12-03"))
	result := f.request("POST", "/transactions/batch-delete", object{
		"ids": []int64{1, 2, 3}, "base_versions": transactionVersions(f),
	}, 200, "")
	eq(t, result["deleted"], 1)
	eq(t, len(result["conflicts"].([]any)), 2)
	eq(t, f.get("/transactions/1/delete-preview"), preview)
	eq(t, rows(f.get("/accounts"))[0].(object)["balance_cents"], 43000)
	eq(t, f.get("/transactions")["expense_cents"], 7000)
	eq(t, f.get("/transactions")["income_cents"], 0)

	dup := f.create("/transactions", tx("expense", 10000, "2026-12-01"))
	eq(t, dup["suspect_of_id"], 1)
	second := tx("income", 1000, "2026-12-04")
	second["refund_of_id"] = dup["id"]
	f.create("/transactions", second)
	path := fmt.Sprintf("/transactions/%d", objID(dup))
	f.request("POST", path+"/resolve-duplicate", object{
		"action": "merge", "base_updated_at": dup["updated_at"], "original_updated_at": orig["updated_at"],
	}, 409, "")
	eq(t, f.get(path + "/delete-preview")["transaction"].(object)["refunded_cents"], 1000)
}

func TestDeleteRefundChoices(t *testing.T) {
	allowParallel(t)
	for _, action := range []string{"delete", "keep_income", "relink"} {
		t.Run(action, func(t *testing.T) {
			f, orig, refund := refundFixture(t)
			excluded := tx("income", 1000, "2027-01-03")
			excluded["refund_of_id"] = 1
			excluded["exclude_from_stats"] = true
			extra := f.create("/transactions", excluded)
			req := deleteDecision(orig, refund, action)
			req["refund_versions"].(object)["3"] = extra["updated_at"]
			eq(t, len(f.get("/transactions/1/delete-preview")["refunds"].([]any)), 2)
			if action == "relink" {
				replacement := tx("expense", 4000, "2026-12-10")
				replacement["category_id"] = 2
				target := f.create("/transactions", replacement)
				req["target_id"], req["target_updated_at"] = target["id"], target["updated_at"]
			}
			path := "/transactions/1/delete-with-refunds"
			res := f.request("POST", path, req, 200, "")
			f.request("POST", path, req, 409, "")
			after := f.get("/transactions")
			balance := rows(f.get("/accounts"))[0].(object)["balance_cents"]
			if action == "delete" {
				eq(t, res["deleted"], 3)
				eq(t, after["total"], 0)
				eq(t, balance, 50000)
				return
			}
			eq(t, res["deleted"], 1)
			retained := rows(after)
			if action == "keep_income" {
				eq(t, after["income_cents"], 3000)
				eq(t, after["expense_cents"], 0)
				eq(t, balance, 54000)
			} else {
				eq(t, after["income_cents"], 0)
				eq(t, after["expense_cents"], 1000)
				eq(t, balance, 50000)
				target := f.get("/transactions/4/delete-preview")
				eq(t, target["transaction"].(object)["refunded_cents"], 4000)
				retained = target["refunds"].([]any)
				eq(t, retained[0].(object)["category_name"], target["transaction"].(object)["category_name"])
			}
			eq(t, len(retained), 2)
			eq(t, retained[0].(object)["exclude_from_stats"], true)
			for i, item := range retained {
				tx := item.(object)
				eq(t, tx["refund_of_id"], req["target_id"])
				previous := []object{extra, refund}[i]
				if tx["updated_at"] == previous["updated_at"] {
					t.Fatal("retained refund did not get a new version")
				}
			}
		})
	}
}

func TestDeleteRefundRevalidatesPreview(t *testing.T) {
	allowParallel(t)
	f, orig, refund := refundFixture(t)
	const path = "/transactions/1/delete-with-refunds"
	req := deleteDecision(orig, refund, "relink")
	f.request("POST", path, req, 400, "")
	target := f.create("/transactions", tx("expense", 3500, "2026-12-03"))
	req["target_id"], req["target_updated_at"] = target["id"], "old"
	f.request("POST", path, req, 409, "")
	req["target_updated_at"] = target["updated_at"]
	used := tx("income", 550, "2026-12-04")
	used["refund_of_id"] = target["id"]
	f.create("/transactions", used)
	f.request("POST", path, req, 400, "")
	req = deleteDecision(orig, refund, "delete")
	req["base_updated_at"] = ""
	f.request("POST", path, req, 409, "")
	req["base_updated_at"] = orig["updated_at"]
	newRefund := tx("income", 100, "2026-12-05")
	newRefund["refund_of_id"] = 1
	extra := f.create("/transactions", newRefund)
	f.request("POST", path, req, 409, "") // changed set, unchanged parent version
	req["refund_versions"].(object)["5"] = extra["updated_at"]
	newRefund["remark"] = "另一台设备修改"
	f.request("PUT", "/transactions/5", newRefund, 200, "")
	f.request("POST", path, req, 409, "")
	eq(t, f.get("/transactions")["total"], 5)
	eq(t, f.get("/transactions/1/delete-preview")["transaction"].(object)["refunded_cents"], 3100)
	eq(t, rows(f.get("/accounts"))[0].(object)["balance_cents"], 40150)
}

func TestRefundDecisionRollsBackOnDebtFailure(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("credit", 0)
	orig := f.create("/transactions", tx("expense", 10000, "2026-12-01"))
	income := tx("income", 3000, "2026-12-02")
	income["refund_of_id"] = 1
	refund := f.create("/transactions", income)
	before := f.get("/transactions/1/delete-preview")
	f.request("POST", "/transactions/1/delete-with-refunds", deleteDecision(orig, refund, "keep_income"), 400, "")
	eq(t, f.get("/transactions/1/delete-preview"), before)
	eq(t, rows(f.get("/accounts"))[0].(object)["balance_cents"], 7000)
	eq(t, len(rows(f.get("/accounts/logs"))), 2)
	f.request("POST", "/transactions/1/delete-with-refunds", deleteDecision(orig, refund, "delete"), 200, "")
	eq(t, rows(f.get("/accounts"))[0].(object)["balance_cents"], 0)
}

func TestDeleteRefundRequiresExactIDsAndTarget(t *testing.T) {
	allowParallel(t)
	f, orig, refund := refundFixture(t)
	const path = "/transactions/1/delete-with-refunds"
	peer := f.create("/transactions", tx("income", 1500, "2026-12-03"))
	req := deleteDecision(orig, refund, "keep_income")
	req["refund_versions"] = object{fmt.Sprint(peer["id"]): peer["updated_at"]}
	f.request("POST", path, req, 409, "") // right count, wrong ID
	req = deleteDecision(orig, refund, "delete")
	req["target_id"] = peer["id"]
	f.request("POST", path, req, 400, "")
	req["action"] = "relink"
	f.request("POST", path, req, 409, "") // no version for destination
	req["target_updated_at"] = peer["updated_at"]
	f.request("POST", path, req, 400, "") // income is not a valid destination
	req["target_id"], req["target_updated_at"] = orig["id"], orig["updated_at"]
	f.request("POST", path, req, 400, "")
	eq(t, f.get("/transactions")["total"], 3)
	eq(t, f.get("/transactions/1/delete-preview")["refunds"], []object{refund})
	eq(t, rows(f.get("/accounts"))[0].(object)["balance_cents"], 44500)
}
