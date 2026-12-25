package main

import "testing"

func TestSplitRefundVersionsAndMonthlyTotals(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("cash", 10000)
	for _, id := range []int{1, 2} {
		f.request("PUT", "/budgets/categories", object{"category_id": id, "month": "2024-02", "limit_cents": 1000}, 200, "")
	}
	expense := tx("expense", 1000, "2024-02-20")
	expense["category_id"] = 1
	f.create("/transactions", expense)
	const path = "/transactions/1/splits"
	version := func(d object) object {
		return object{"base_updated_at": d["transaction"].(object)["updated_at"], "refund_versions": d["refund_versions"]}
	}
	parts := func(id, amount int) []object {
		return []object{{"category_id": id, "amount_cents": amount}, {"category_id": 1, "amount_cents": 500}}
	}
	initial := f.get(path)
	in := version(initial)
	in["items"] = parts(2, 500)
	split := f.request("PUT", path, in, 200, "")
	eq(t, rows(f.get("/splits?split_only=1"))[0].(object)["split_count"], 2)
	f.request("PUT", "/transactions/1", tx("expense", 1001, "2024-02-20"), 409, "")
	f.request("DELETE", "/transactions/1", nil, 409, "")
	checkFlowBalance(f, 9000, 1)
	refund := tx("income", 1, "2024-02-21")
	refund["refund_of_id"] = 1
	f.create("/transactions", refund)
	current := f.get(path)
	stale := version(current)
	stale["refund_versions"] = split["refund_versions"]
	f.request("DELETE", path, stale, 409, "")
	stale["items"] = parts(2, 500)
	f.request("PUT", path, stale, 409, "")
	f.request("DELETE", path, object{"base_updated_at": stale["base_updated_at"]}, 409, "")
	for _, items := range [][]object{parts(2, 499), parts(2, 501), parts(1, 500), parts(99999, 500)} {
		bad := version(current)
		bad["items"] = items
		f.request("PUT", path, bad, 400, "")
	}
	eq(t, f.get(path), current)
	checkFlowBalance(f, 9001, 2)
	// Equal shares give the first refunded cent to the lower category ID.
	budgets := f.get("/budgets?month=2024-02")["categories"].([]any)
	eq(t, budgets[0].(object)["spent_cents"], 499)
	eq(t, budgets[1].(object)["spent_cents"], 500)
	refund["amount_cents"], refund["occurred_on"] = 999, "2024-03-01"
	f.create("/transactions", refund)
	f.request("DELETE", path, version(current), 409, "")
	for month, sign := range map[string]int{"2024-02": 1, "2024-03": -1} {
		report := f.get("/analytics/categories?period=month&type=expense&value=" + month)
		eq(t, report["total_cents"], sign*999)
		got := object{}
		for _, raw := range rows(report) {
			item := raw.(object)
			got[JSON(item["category_id"])] = item["amount_cents"]
		}
		eq(t, got, object{"1": sign * 499, "2": sign * 500})
	}
	eq(t, f.get("/analytics/categories?period=year&type=expense&value=2024")["total_cents"], 0)
	detail := f.get(path)
	removed := f.request("DELETE", path, version(detail), 200, "")
	eq(t, len(rows(removed)), 0)
	eq(t, f.get("/splits?split_only=1")["total"], 0)
	eq(t, f.get("/budgets?month=2024-02")["categories"].([]any)[0].(object)["spent_cents"], 999)
	checkFlowBalance(f, 10000, 3)
}
