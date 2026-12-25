package main

import (
	"fmt"
	"math"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
)

const sharingPath = "/transactions/1/sharing"
const receivePath = sharingPath + "/receive"

func sharingBody(detail object, data object) object {
	row := detail["transaction"].(object)
	data["base_updated_at"] = row["updated_at"]
	data["base_refunded_cents"] = row["refunded_cents"]
	return data
}

func shareDraft(state object, mode string, people ...object) object {
	return sharingBody(state, object{"mode": mode, "participants": people})
}

func sharePayment(state object, name string, amount, account int) object {
	return sharingBody(state, object{"name": name, "amount_cents": amount, "account_id": account, "occurred_on": "2026-12-01", "confirmed": true})
}

func startSharing(t *testing.T, amount int64) *fixture {
	t.Helper()
	f := setup(t)
	f.account("bank", 10000)
	f.account("wallet", 0)
	f.create("/transactions", tx("expense", amount, "2026-11-30"))
	return f
}

func TestSharingEqualPaymentsAndStatistics(t *testing.T) {
	allowParallel(t)
	f := startSharing(t, 100)
	initial := f.get(sharingPath)
	eq(t, initial["plan"], nil)
	draft := shareDraft(initial, "equal", object{"name": "甲"}, object{"name": "乙"})
	state := f.request("PUT", sharingPath, draft, 200, "")
	eq(t, state["self_cents"], 34)
	plan := state["plan"].(object)
	eq(t, plan["expected_cents"], 66)
	for _, p := range plan["participants"].([]any) {
		eq(t, p.(object)["remaining_cents"], 33)
	}
	f.request("PUT", sharingPath, draft, 409, "")
	checkFlowBalance(f, 9900, 1)
	eq(t, rows(f.get("/transactions/sharing?status=open"))[0].(object)["remaining_cents"], 66)
	pay := sharePayment(state, "甲", 12, 2)
	f.request("POST", receivePath, pay, 400, "")
	pay["confirmed"] = false
	f.request("POST", receivePath, pay, 400, "alpha")
	pay["confirmed"] = true
	partial := f.request("POST", receivePath, pay, 200, "alpha")
	eq(t, f.request("POST", receivePath, pay, 200, "alpha"), partial)
	eq(t, partial["plan"].(object)["participants"].([]any)[0].(object)["remaining_cents"], 21)
	f.request("POST", receivePath, pay, 409, "late")
	f.request("POST", receivePath, sharePayment(partial, "乙", 12, 2), 409, "alpha")
	f.request("POST", receivePath, sharePayment(partial, "甲", 22, 1), 400, "over")
	f.request("POST", receivePath, sharePayment(partial, "甲", 0, 1), 400, "zero")
	part2 := f.request("POST", receivePath, sharePayment(partial, "甲", 21, 1), 200, "second")
	done := f.request("POST", receivePath, sharePayment(part2, "乙", 33, 2), 200, "third")
	eq(t, done["plan"].(object)["remaining_cents"], 0)
	eq(t, done["transaction"].(object)["refunded_cents"], 66)
	eq(t, f.get("/transactions/sharing?status=open")["total"], 0)
	eq(t, rows(f.get("/transactions/sharing?status=settled"))[0].(object)["received_cents"], 66)
	eq(t, f.get("/transactions")["total"], 4)
	eq(t, f.get("/transactions")["expense_cents"], 34)
	eq(t, f.get("/accounts/logs?account_id=2")["total"], 2)
	acc := rows(f.get("/accounts"))
	eq(t, acc[0].(object)["balance_cents"], 9921)
	eq(t, acc[1].(object)["balance_cents"], 45)
	for month, expense := range map[string]int{"2026-11": 100, "2026-12": -66} {
		for _, path := range []string{"/transactions?month=", "/analytics/overview?period=month&value="} {
			res := f.get(path + month)
			eq(t, res["income_cents"], 0)
			eq(t, res["expense_cents"], expense)
		}
	}
	f.request("POST", receivePath, sharePayment(done, "乙", 1, 1), 400, "fourth")
	eq(t, f.request("POST", receivePath, pay, 200, "alpha"), done)
}

func TestSharingReservationEditAndCancellation(t *testing.T) {
	allowParallel(t)
	f := startSharing(t, 500)
	before := f.get(sharingPath)
	ref := tx("income", 120, "2026-12-02")
	ref["refund_of_id"] = 1
	f.create("/transactions", ref)
	org := object{"name": "单位", "amount_cents": 300}
	f.request("PUT", sharingPath, shareDraft(before, "reimbursement", org), 409, "")
	fresh := f.get(sharingPath)
	eq(t, fresh["basis_cents"], 380)
	for _, invalid := range [][]object{
		{{"name": "本人", "amount_cents": 2}},
		{org, {"name": " 单位 ", "amount_cents": 3}},
		{org, {"name": "某人", "amount_cents": math.MaxInt64}},
		{{"name": "某人", "amount_cents": 381}},
		{{"name": "某人", "amount_cents": 1.5}},
	} {
		f.request("PUT", sharingPath, shareDraft(fresh, "custom", invalid...), 400, "")
	}
	state := f.request("PUT", sharingPath, shareDraft(fresh, "reimbursement", org), 200, "")
	eq(t, state["self_cents"], 80)
	ref["amount_cents"] = 81
	ref["client_key"] = "sharing/forged"
	f.request("POST", "/transactions", ref, 409, "")
	ref["amount_cents"] = 201
	f.request("PUT", "/transactions/2", ref, 409, "")
	ref["amount_cents"] = 80
	f.create("/transactions", ref)
	f.request("POST", receivePath, sharePayment(state, "单位", 200, 2), 409, "partial")
	state = f.get(sharingPath)
	eq(t, state["self_cents"], 0)
	state = f.request("POST", receivePath, sharePayment(state, "单位", 200, 2), 200, "partial")
	eq(t, state["other_refunded_cents"], 200)
	eq(t, state["plan"].(object)["remaining_cents"], 100)
	f.request("PUT", sharingPath, shareDraft(state, "advance", object{"name": "单位", "amount_cents": 199}), 400, "")
	state = f.request("PUT", sharingPath, shareDraft(state, "custom", object{"name": "单位", "amount_cents": 215}, object{"name": "同行人", "amount_cents": 30}), 200, "")
	eq(t, state["self_cents"], 55)
	eq(t, state["plan"].(object)["remaining_cents"], 45)
	f.request("DELETE", "/transactions/1", nil, 409, "")
	f.request("PUT", "/transactions/1", tx("expense", 600, "2026-11-30"), 409, "")
	f.request("POST", "/transactions/batch-update", object{"ids": []int{1}, "exclude_from_stats": true, "base_versions": transactionVersions(f)}, 409, "")
	rc := state["plan"].(object)["receipts"].([]any)[0].(object)
	path := fmt.Sprintf("/transactions/%v", rc["refund_id"])
	f.request("DELETE", path, nil, 409, "")
	f.request("PUT", path, tx("income", 10, "2026-12-01"), 409, "")
	versions := transactionVersions(f)
	delete(versions, "1")
	f.request("POST", "/transactions/1/delete-with-refunds", object{"action": "delete", "base_updated_at": state["transaction"].(object)["updated_at"], "refund_versions": versions}, 409, "")
	eq(t, f.get(sharingPath), state)
	f.request("POST", sharingPath+"/cancel", sharingBody(state, object{}), 400, "")
	result := f.request("POST", sharingPath+"/cancel", sharingBody(state, object{"confirmed": true}), 200, "")
	eq(t, result["plan"], nil)
	eq(t, result["other_refunded_cents"], 400)
	eq(t, result["basis_cents"], 100)
	eq(t, f.get("/transactions")["expense_cents"], 100)
	eq(t, rows(f.get("/accounts"))[1].(object)["balance_cents"], 200)
	f.request("DELETE", path, nil, 200, "")
	eq(t, f.get(sharingPath)["basis_cents"], 300)
}

func TestSharingConcurrentRetriesAndReversal(t *testing.T) {
	allowParallel(t)
	f := startSharing(t, 400)
	draft := shareDraft(f.get(sharingPath), "advance", object{"name": "朋友", "amount_cents": 360})
	state := f.request("PUT", sharingPath, draft, 200, "")
	race := func(body object, keys ...string) map[int]int {
		start := make(chan struct{})
		out := make([]*httptest.ResponseRecorder, len(keys))
		var group sync.WaitGroup
		for i, key := range keys {
			req := httptest.NewRequest("POST", "/api/v1"+receivePath, strings.NewReader(JSON(body)))
			req.Header.Set("Authorization", "Bearer "+f.token)
			req.Header.Set("Idempotency-Key", key)
			out[i] = httptest.NewRecorder()
			group.Go(func() { <-start; f.r.ServeHTTP(out[i], req) })
		}
		close(start)
		group.Wait()
		counts := map[int]int{}
		for _, response := range out {
			counts[response.Code]++
		}
		return counts
	}
	pay := sharePayment(state, "朋友", 50, 1)
	eq(t, race(pay, "same", "same", "same"), map[int]int{200: 3})
	checkFlowBalance(f, 9650, 2)
	partial := f.get(sharingPath)
	eq(t, race(sharePayment(partial, "朋友", 50, 1), "one", "two"), map[int]int{200: 1, 409: 1})
	checkFlowBalance(f, 9700, 3)
	current := f.get(sharingPath)
	eq(t, current["plan"].(object)["received_cents"], 100)
	undo := sharingBody(current, object{"confirmed": true, "refund_id": 2})
	next := f.request("POST", sharingPath+"/reverse", undo, 200, "")
	eq(t, next["plan"].(object)["received_cents"], 50)
	eq(t, next["plan"].(object)["remaining_cents"], 310)
	f.request("POST", sharingPath+"/reverse", undo, 409, "")
	f.request("POST", receivePath, pay, 409, "same")
	event := rows(f.get("/transactions/trash"))[0].(object)
	eq(t, event["action"], "undo")
	eq(t, event["can_restore"], false)
	checkFlowBalance(f, 9650, 4)
}

func TestSharingExcludedAndArchive(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("bank", 10000)
	expense := tx("expense", 100, "2026-11-30")
	expense["exclude_from_stats"] = true
	f.create("/transactions", expense)
	draft := shareDraft(f.get(sharingPath), "advance", object{"name": "朋友", "amount_cents": 100})
	state := f.request("PUT", sharingPath, draft, 200, "")
	next := f.request("POST", receivePath, sharePayment(state, "朋友", 10, 1), 200, "paid")
	eq(t, f.get("/transactions?month=2026-12")["expense_cents"], 0)
	snap := f.get("/backup/export")
	f.request("POST", "/backup/restore", snap, 200, "")
	eq(t, f.get(sharingPath), next)
	data := snap["data"].(object)
	data["share_receipts"].([]any)[0].(object)["name"] = "另一位"
	f.request("POST", "/backup/restore", snap, 400, "")
	eq(t, f.get(sharingPath), next)
}

func TestSharingConcurrentPlanAndOrdinaryRefund(t *testing.T) {
	allowParallel(t)
	f := startSharing(t, 100)
	draft := shareDraft(f.get(sharingPath), "advance", object{"name": "同行人", "amount_cents": 80})
	refund := tx("income", 50, "2026-12-01")
	refund["refund_of_id"] = 1
	plan, paid := raceFlowWrites(f, flowWrite{"PUT", sharingPath, draft}, flowWrite{"POST", "/transactions", refund})
	view := f.get(sharingPath)
	switch {
	case plan.Code == 200 && paid.Code == 409:
		eq(t, view["plan"].(object)["remaining_cents"], 80)
		eq(t, view["self_cents"], 20)
		eq(t, view["other_refunded_cents"], 0)
		checkFlowBalance(f, 9900, 1)
	case plan.Code == 409 && paid.Code == 201:
		eq(t, view["plan"], nil)
		eq(t, view["other_refunded_cents"], 50)
		eq(t, view["basis_cents"], 50)
		checkFlowBalance(f, 9950, 2)
	default:
		t.Fatalf("plan %d %s, refund %d %s", plan.Code, plan.Body, paid.Code, paid.Body)
	}
}

func TestSharingFailedPostingRollsBack(t *testing.T) {
	allowParallel(t)
	f := startSharing(t, 100)
	f.account("credit", 0)
	draft := shareDraft(f.get(sharingPath), "reimbursement", object{"name": "单位", "amount_cents": 80})
	initial := f.request("PUT", sharingPath, draft, 200, "")
	payment := sharePayment(initial, "单位", 15, 3)
	// A credit account cannot end up with negative debt. This fails after
	// ledger insertion and account posting, so both effects must roll back.
	f.request("POST", receivePath, payment, 400, "bad-debt")
	eq(t, f.get(sharingPath), initial)
	eq(t, f.get("/accounts/logs?account_id=3")["total"], 0)
	eq(t, f.get("/transactions")["total"], 1)
	f.request("PUT", "/accounts/2", object{"is_archived": true}, 200, "")
	f.request("POST", receivePath, sharePayment(initial, "单位", 15, 2), 400, "archived")
	eq(t, f.get(sharingPath), initial)
	f.request("POST", receivePath, sharePayment(initial, "单位", 15, 1), 200, "bad-debt")
	checkFlowBalance(f, 9915, 2)
}
