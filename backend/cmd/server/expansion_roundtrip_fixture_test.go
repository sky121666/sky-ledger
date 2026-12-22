package main

const (
	expansionSplits   = "/transactions/1/splits"
	expansionCard     = "/liabilities/cards/1?as_of=2024-02-29"
	expansionRollover = "/budgets/plans/rollover"
	expansionGoals    = "/budgets/plans/goals"
	expansionSubs     = "/budgets/plans/subscriptions"
)

func expansionRule(f *fixture) {
	f.t.Helper()
	f.create("/rules", object{
		"field": "merchant", "mode": "exact", "pattern": "文具店", "type": "expense",
		"category_id": 1, "priority": 50, "enabled": true,
	})
}

func expansionPurchase(f *fixture) object {
	f.t.Helper()
	f.account("credit", 0)
	f.account("bank", 50000)
	f.request("PUT", "/liabilities/cards/1", object{
		"version": 0, "statement_day": 20, "due_day": 5, "minimum_bps": 1000,
		"minimum_floor_cents": 100, "opening_cents": 0,
	}, 200, "")
	expansionRule(f)
	entry := tx("expense", 10000, "2024-02-12")
	entry["remark"], entry["tags"] = "文具店", []string{"差旅"}
	purchase := f.request("POST", "/transactions", entry, 201, "purchase")
	eq(f.t, purchase["category_id"], 1)
	split := f.request("PUT", expansionSplits, object{
		"base_updated_at": purchase["updated_at"], "refund_versions": object{},
		"items": []object{{"category_id": 1, "amount_cents": 6001}, {"category_id": 2, "amount_cents": 3999}},
	}, 200, "")
	filesRequest{method: "POST", path: filesURL, mime: "image/png", raw: filesPNG(f.t, 37), version: filesVersion(split)}.expect(f, 201)
	refund := tx("income", 1001, "2024-02-13")
	refund["refund_of_id"] = 1
	f.create("/transactions", refund)
	draft := shareDraft(f.get(sharingPath), "reimbursement", object{"name": "单位", "amount_cents": 4000})
	state := f.request("PUT", sharingPath, draft, 200, "")
	pay := sharePayment(state, "单位", 1999, 1)
	pay["occurred_on"] = "2024-02-14"
	state = f.request("POST", receivePath, pay, 200, "first-part")
	eq(f.t, state["plan"].(object)["remaining_cents"], 2001)
	eq(f.t, state["other_refunded_cents"], 1001)
	eq(f.t, state["self_cents"], 4999)
	return pay
}

func expansionPlans(f *fixture) object {
	f.t.Helper()
	budget := f.request("PUT", "/budgets/monthly", object{"month": "2024-02", "limit_cents": 20000}, 200, "")
	for _, id := range []int{1, 2} {
		f.request("PUT", "/budgets/categories", object{"month": "2024-02", "category_id": id, "limit_cents": 10000}, 200, "")
	}
	preview := f.get(expansionRollover + "?month=2024-02")
	eq(f.t, rows(preview)[0].(object)["amount_cents"], 13000)
	body := object{"month": "2024-02", "confirm": true, "budget_ids": []any{budget["id"]}, "preview_token": preview["preview_token"]}
	eq(f.t, f.request("POST", expansionRollover, body, 200, "")["applied"], 1)
	goal := f.create(expansionGoals, object{"name": "旅行", "target_cents": 30000, "client_key": "goal"})
	f.create(expansionGoals+"/1/entries", object{
		"version": goal["version"], "client_key": "deposit", "amount_cents": 1200, "occurred_on": "2024-02-15",
	})
	f.create(expansionSubs, object{
		"name": "音乐", "amount_cents": 1600, "frequency": "monthly", "anchor_on": "2024-01-31",
		"reminder_days": 3, "status": "active", "client_key": "music",
	})
	return body
}

func expansionReconcile(f *fixture) object {
	f.t.Helper()
	bill := bankRequestFor(bankCSVHead+"2024-02-12,支出,100.00,文具店,BUY\n"+
		"2024-02-13,退款,10.01,备注,RETURN\n2024-02-14,收入,19.99,报销,CLAIM", 7000)
	bill["start_on"], bill["end_on"] = "2024-02-01", "2024-02-29"
	previewBank(f, bill, 1, 2, 3)
	report := f.request("POST", "/bank/confirm", bill, 200, "")
	eq(f.t, report["ledger_cents"], 7000)
	eq(f.t, report["difference_cents"], 0)
	eq(f.t, report["imported"], 0)
	return bill
}

func checkExpansionAmounts(f *fixture, first, second int) {
	f.t.Helper()
	total := first + second
	for _, path := range []string{"/transactions?month=2024-02", "/analytics/overview?period=month&value=2024-02"} {
		data := f.get(path)
		eq(f.t, data["income_cents"], 0)
		eq(f.t, data["expense_cents"], total)
	}
	budget := f.get("/budgets?month=2024-02")
	eq(f.t, budget["monthly"].(object)["spent_cents"], total)
	categories := budget["categories"].([]any)
	analytics := rows(f.get("/analytics/categories?period=month&value=2024-02&type=expense"))
	eq(f.t, len(categories), 2)
	eq(f.t, len(analytics), 2)
	for i, cents := range []int{first, second} {
		eq(f.t, categories[i].(object)["category_id"], i+1)
		eq(f.t, categories[i].(object)["spent_cents"], cents)
		eq(f.t, analytics[i].(object)["category_id"], i+1)
		eq(f.t, analytics[i].(object)["amount_cents"], cents)
		eq(f.t, analytics[i].(object)["tx_count"], 1)
	}
	card := f.get(expansionCard)
	eq(f.t, card["billed_cents"], total)
	eq(f.t, card["minimum_cents"], (total+9)/10)
	eq(f.t, rows(f.get("/accounts"))[0].(object)["balance_cents"], total)
}
