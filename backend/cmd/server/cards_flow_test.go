package main

import (
	"fmt"
	"maps"
	"math"
	"testing"
)

const cardPath = "/liabilities/cards/1"

func cardConfiguration() object {
	return object{"version": 0, "statement_day": 31, "due_day": 10, "minimum_bps": 1000,
		"minimum_floor_cents": 0, "opening_cents": 1000, "manual_minimum_cents": nil}
}

func TestCardsTransactionsFlow(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.create("/accounts", object{"type": "credit", "name": "账单卡", "initial_balance_cents": 1000, "credit_limit_cents": 20000})
	f.account("bank", 50000)
	f.account("credit", 21000)
	f.request("PUT", cardPath, cardConfiguration(), 200, "")
	f.create("/transactions", tx("expense", 500, "2024-01-31"))
	charge := tx("expense", 6001, "2024-02-29")
	charge["exclude_from_stats"] = true
	old := f.create("/transactions", charge)
	payment := tx("transfer", 1000, "2024-02-15")
	payment["account_id"], payment["to_account_id"] = 2, 1
	f.create("/transactions", payment)
	refund := tx("income", 100, "2024-02-29")
	refund["refund_of_id"] = old["id"]
	f.create("/transactions", refund)
	fresh := f.create("/transactions", tx("expense", 1200, "2024-03-01"))
	refund["occurred_on"], refund["amount_cents"] = "2024-03-02", 300
	f.create("/transactions", refund)
	refund["refund_of_id"], refund["amount_cents"] = fresh["id"], 200
	f.create("/transactions", refund)
	payment["amount_cents"], payment["occurred_on"] = 250, "2024-03-03"
	p := f.request("POST", "/transactions", payment, 201, "card-repayment")
	eq(t, f.request("POST", "/transactions", payment, 201, "card-repayment"), p)
	out := tx("transfer", 400, "2024-03-04")
	out["to_account_id"] = 2
	f.create("/transactions", out)
	f.create("/transactions", tx("expense", 700, "2024-04-01"))
	eq(t, rows(f.get("/accounts"))[0].(object)["balance_cents"], 7951)
	eq(t, f.get("/liabilities/cards/3?as_of=2024-03-04")["debt_cents"], 21000)
	onDay := f.get(cardPath + "?as_of=2024-02-29")
	eq(t, onDay["billed_cents"], 6401)
	eq(t, onDay["unbilled_cents"], 0)
	eq(t, onDay["paid_cents"], 0)
	const path = cardPath + "?as_of=2024-03-04"
	bill := f.get(path)
	for k, want := range (object{"statement_start": "2024-02-01", "statement_on": "2024-02-29", "due_on": "2024-03-10",
		"next_statement_on": "2024-03-31", "days_until_due": 6, "carry_cents": 1500, "billed_cents": 6401,
		"paid_cents": 250, "offset_cents": 300, "remaining_cents": 5851, "unbilled_cents": 1400, "debt_cents": 7251,
		"available_cents": 12749, "minimum_cents": 641, "minimum_remaining_cents": 91}) {
		if JSON(bill[k]) != JSON(want) {
			t.Errorf("%s got %s want %s", k, JSON(bill[k]), JSON(want))
		}
	}
	eq(t, len(rows(bill)), 8)
	eq(t, rows(bill)[0].(object)["kind"], "transfer_out")
	eq(t, rows(bill)[1].(object)["applied_cents"], 250)
	eq(t, rows(bill)[2].(object)["applied_cents"], 0)
	eq(t, rows(bill)[3].(object)["applied_cents"], 300)

	// A correction and deletion create log reversals. Neither is another payment.
	payment["amount_cents"] = 6301
	target := fmt.Sprint("/transactions/", p["id"])
	f.request("PUT", target, payment, 200, "")
	paid := f.get(path)
	eq(t, paid["paid_cents"], 6101)
	eq(t, paid["remaining_cents"], 0)
	eq(t, paid["unbilled_cents"], 1200)
	eq(t, paid["minimum_remaining_cents"], 0)
	f.request("DELETE", target, nil, 200, "")
	eq(t, f.get(path)["remaining_cents"], 6101)
	eq(t, len(rows(f.get(path))), 7)
	eq(t, f.get(cardPath + "?as_of=2024-03-11")["days_until_due"], -1)
}

func TestCardsSettingsFlow(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("credit", 4000)
	f.account("loan", 15000)
	f.account("bank", 20000)
	before := f.get("/net-worth")
	defaults := f.get(cardPath)
	eq(t, defaults["settings"].(object)["version"], 0)
	eq(t, defaults["settings"].(object)["opening_cents"], 4000)
	eq(t, defaults["billed_cents"], 4000)
	cfg := cardConfiguration()
	for key, value := range (object{"version": -1, "statement_day": 0, "due_day": 32, "opening_cents": -1,
		"minimum_bps": 10001, "minimum_floor_cents": -1, "manual_minimum_cents": -1}) {
		bad := maps.Clone(cfg)
		bad[key] = value
		f.request("PUT", cardPath, bad, 400, "")
	}
	cfg["minimum_bps"] = 0
	f.request("PUT", cardPath, cfg, 400, "")
	cfg["minimum_floor_cents"], cfg["manual_minimum_cents"] = 135, 201
	got := f.request("PUT", cardPath, cfg, 200, "")
	eq(t, got["minimum_cents"], 201)
	eq(t, f.get(cardPath)["minimum_cents"], 201)
	eq(t, f.get(cardPath + "?as_of=2023-02-28")["minimum_cents"], 135)
	eq(t, got["billed_cents"], 1000)
	eq(t, got["settings"].(object)["version"], 1)
	f.request("PUT", cardPath, cfg, 409, "")
	eq(t, f.get("/net-worth"), before)
	eq(t, len(rows(f.get("/accounts/logs"))), 0)
	eq(t, len(rows(f.get("/liabilities/plans"))), 0)
	cfg["manual_minimum_cents"], cfg["version"] = nil, 1
	eq(t, f.request("PUT", cardPath, cfg, 200, "")["minimum_cents"], 135)
	for _, path := range []string{"/liabilities/cards/2", "/liabilities/cards/3"} {
		f.request("PUT", path, cfg, 400, "")
		f.request("GET", path, nil, 400, "")
	}
	f.request("GET", cardPath+"?as_of=2023-02-29", nil, 400, "")
	f.request("GET", cardPath+"?as_of=9999-12-31", nil, 400, "")
	f.request("PUT", "/accounts/1", object{"is_archived": true}, 200, "")
	f.request("GET", cardPath, nil, 400, "")
	f.request("PUT", cardPath, cfg, 400, "")
	f.request("GET", "/liabilities/cards/100", nil, 404, "")
}

func TestCardsIndependentPostings(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("credit", 1000)
	f.account("bank", 20000)
	f.account("loan", 3000)
	f.request("PUT", cardPath, cardConfiguration(), 200, "")
	f.request("POST", "/accounts/1/adjust", object{"target_balance_cents": 2000, "occurred_on": "2024-02-29", "remark": "补记"}, 200, "")
	f.create("/liabilities/plans", object{"name": "卡分期", "account_id": 1, "total_cents": 1000, "installment_cents": 500,
		"total_periods": 2, "next_due_date": "2024-03-10"})
	f.create("/liabilities/plans", object{"name": "贷款分期", "account_id": 3, "total_cents": 3000, "installment_cents": 1000,
		"total_periods": 3, "next_due_date": "2024-03-10"})
	f.request("POST", "/liabilities/plans/1/pay", object{"amount_cents": 500, "from_account_id": 2, "occurred_on": "2024-03-10"}, 200, "")
	bill := f.get(cardPath + "?as_of=2024-03-10")
	eq(t, bill["billed_cents"], 2000)
	eq(t, bill["paid_cents"], 0)
	eq(t, bill["offset_cents"], 500)
	eq(t, bill["remaining_cents"], 1500)
	eq(t, rows(bill)[0].(object)["kind"], "installment")
	eq(t, rows(bill)[0].(object)["transaction_id"], nil)
	eq(t, rows(bill)[1].(object)["kind"], "adjustment")
	eq(t, bill["available_cents"], 0)
	plans := f.get("/liabilities/plans")
	transfer := tx("transfer", 1500, "2024-03-11")
	transfer["account_id"], transfer["to_account_id"] = 2, 1
	f.create("/transactions", transfer)
	eq(t, f.get(cardPath + "?as_of=2024-03-11")["remaining_cents"], 0)
	eq(t, f.get("/liabilities/plans"), plans)
	eq(t, rows(f.get("/accounts"))[2].(object)["balance_cents"], 3000)
	eq(t, len(rows(f.get("/transactions"))), 1)
}

func TestCardsRefundAccountAndAsOf(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("credit", 1000)
	f.account("bank", 10000)
	f.request("PUT", cardPath, cardConfiguration(), 200, "")
	original := f.create("/transactions", tx("expense", 500, "2024-03-05"))
	refund := tx("income", 200, "2024-03-02")
	refund["refund_of_id"] = original["id"]
	f.create("/transactions", refund)
	// A backdated refund can precede its original purchase. Do not assign
	// credits to a purchase missing from this historical view.
	early := f.get(cardPath + "?as_of=2024-03-03")
	eq(t, early["remaining_cents"], 800)
	eq(t, early["debt_cents"], 800)
	refund["account_id"], refund["occurred_on"] = 2, "2024-03-10"
	f.create("/transactions", refund)
	later := f.get(cardPath + "?as_of=2024-03-10")
	eq(t, later["remaining_cents"], 1000)
	eq(t, later["unbilled_cents"], 300)
	eq(t, later["debt_cents"], 1300)
	eq(t, len(rows(later)), 2)
}

func TestCardsSettingsRollbackOnOverflow(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("credit", 1000)
	f.create("/transactions", tx("expense", 1, "2024-01-31"))
	s := cardConfiguration()
	before := f.request("PUT", cardPath, s, 200, "")
	s["version"], s["opening_cents"] = 1, int64(math.MaxInt64)
	f.request("PUT", cardPath, s, 400, "")
	eq(t, f.get(cardPath)["settings"], before["settings"])
	eq(t, rows(f.get("/accounts"))[0].(object)["balance_cents"], 1001)
}
