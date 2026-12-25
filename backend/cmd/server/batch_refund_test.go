package main

import (
	"fmt"
	"math"
	"net/http/httptest"
	"strings"
	"testing"
)

func objID(m object) int64 {
	var n int64
	if _, err := fmt.Sscan(fmt.Sprint(m["id"]), &n); err != nil {
		panic(err)
	}
	return n
}

func TestRefundOffsetAndExcludeFromStats(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	bank := objID(f.create("/accounts", object{"name": "招行", "type": "bank", "initial_balance_cents": 100000}))
	card := objID(f.create("/accounts", object{"name": "信用卡", "type": "credit", "initial_balance_cents": 0, "credit_limit_cents": 500000}))
	food := objID(rows(f.get("/categories?type=expense"))[0].(object))

	f.request("PUT", "/budgets/monthly", object{"month": "2026-12", "limit_cents": 25000}, 200, "")
	f.request("PUT", "/budgets/categories", object{"month": "2026-12", "category_id": food, "limit_cents": 25000}, 200, "")

	orig := f.create("/transactions", object{
		"type": "expense", "amount_cents": 30000, "account_id": bank, "category_id": food,
		"occurred_on": "2026-12-05", "remark": "网购外套", "tags": []string{"购物"},
	})
	origID := objID(orig)

	// Invalid refund cases: expense type, over-limit, refund-of-refund.
	f.request("POST", "/transactions", object{
		"type": "expense", "amount_cents": 1000, "account_id": bank, "refund_of_id": origID, "occurred_on": "2026-12-06",
	}, 400, "")
	f.request("POST", "/transactions", object{
		"type": "income", "amount_cents": 30001, "account_id": bank, "refund_of_id": origID, "occurred_on": "2026-12-06",
	}, 400, "")

	// Partial refund (100元) offsets net expense & inherits original category.
	ref := f.create("/transactions", object{
		"type": "income", "amount_cents": 10000, "account_id": bank, "refund_of_id": origID,
		"occurred_on": "2026-12-06", "remark": "退货差价",
	})
	refID := objID(ref)
	eq(t, ref["category_id"], nil)
	eq(t, ref["category_name"], rows(f.get("/categories?type=expense"))[0].(object)["name"])

	// Second partial refund > remaining 200元 must fail.
	f.request("POST", "/transactions", object{
		"type": "income", "amount_cents": 20001, "account_id": bank, "refund_of_id": origID, "occurred_on": "2026-12-07",
	}, 400, "")
	// Refund of refund must fail.
	f.request("POST", "/transactions", object{
		"type": "income", "amount_cents": 1000, "account_id": bank, "refund_of_id": refID, "occurred_on": "2026-12-07",
	}, 400, "")
	// Editing original below refunded amount or changing type must fail.
	f.request("PUT", fmt.Sprintf("/transactions/%d", origID), object{
		"type": "expense", "amount_cents": 9999, "account_id": bank, "category_id": food, "occurred_on": "2026-12-05",
	}, 400, "")
	f.request("PUT", fmt.Sprintf("/transactions/%d", origID), object{
		"type": "income", "amount_cents": 30000, "account_id": bank, "occurred_on": "2026-12-05",
	}, 400, "")

	// Exclude-from-stats expense (200元) + normal income (5000元).
	f.create("/transactions", object{
		"type": "expense", "amount_cents": 20000, "account_id": card, "category_id": food,
		"occurred_on": "2026-12-08", "remark": "帮朋友垫付", "exclude_from_stats": true,
	})
	f.create("/transactions", object{
		"type": "income", "amount_cents": 500000, "account_id": bank,
		"occurred_on": "2026-12-01", "remark": "工资",
	})

	// Check list summary, analytics, budgets, accounts & widgets consistency.
	txs := f.get("/transactions?month=2026-12")
	eq(t, txs["income_cents"], 500000)
	eq(t, txs["expense_cents"], 20000)

	ov := f.get("/analytics/overview?period=month&value=2026-12")
	eq(t, ov["income_cents"], 500000)
	eq(t, ov["expense_cents"], 20000)

	catStats := rows(f.get("/analytics/categories?period=month&value=2026-12&type=expense"))
	eq(t, len(catStats), 1)
	eq(t, catStats[0].(object)["amount_cents"], 20000)
	eq(t, catStats[0].(object)["tx_count"], 1)

	budget := f.get("/budgets?month=2026-12")
	eq(t, budget["monthly"].(object)["spent_cents"], 20000)
	eq(t, budget["categories"].([]any)[0].(object)["spent_cents"], 20000)

	accs := rows(f.get("/accounts"))
	eq(t, accs[0].(object)["balance_cents"], 580000) // 100000 - 30000 + 10000 + 500000
	eq(t, accs[1].(object)["balance_cents"], 20000)  // debt balance

	// Cross-category filter includes refund inheriting original category.
	byCat := rows(f.get(fmt.Sprintf("/transactions?month=2026-12&category_id=%d", food)))
	eq(t, len(byCat), 3)

	// Widget recent transactions expose inherited category name.
	bundle := f.get("/widgets/bundle?month=2026-12")
	eq(t, bundle["month_expense_cents"], 20000)
	eq(t, bundle["month_income_cents"], 500000)

	// Backup export & restore preserves refund_of_id and exclude_from_stats.
	snap := f.get("/backup/export")
	f.request("POST", "/backup/restore", snap, 200, "")
	txsAfter := f.get("/transactions?month=2026-12")
	eq(t, txsAfter["expense_cents"], 20000)
	eq(t, txsAfter["income_cents"], 500000)

	// CSV export & dry-run check on current DB (before deleting original).
	reqCSV := httptest.NewRequest("GET", "/api/v1/transactions/export/csv?month=2026-12", nil)
	reqCSV.Header.Set("Authorization", "Bearer "+f.token)
	recCSV := httptest.NewRecorder()
	f.r.ServeHTTP(recCSV, reqCSV)
	eq(t, recCSV.Code, 200)
	csvRes := recCSV.Body.String()
	if !strings.Contains(csvRes, "exclude_from_stats") || !strings.Contains(csvRes, "refund_of_tx_id") || !strings.Contains(csvRes, ",true,") {
		t.Fatalf("CSV export missing expected columns/values: %s", csvRes)
	}
	f.request("POST", "/transactions/import/csv", object{"csv_content": csvRes, "default_account_id": bank, "dry_run": true}, 200, "")

	// Keeping a refund as income requires an explicit, versioned choice.
	f.request("DELETE", fmt.Sprintf("/transactions/%d", origID), nil, 409, "")
	f.request("POST", fmt.Sprintf("/transactions/%d/delete-with-refunds", origID), object{
		"action": "keep_income", "base_updated_at": orig["updated_at"],
		"refund_versions": object{fmt.Sprint(refID): ref["updated_at"]},
	}, 200, "")
	afterDel := rows(f.get("/transactions?month=2026-12"))
	for _, raw := range afterDel {
		tx := raw.(object)
		if objID(tx) == refID {
			eq(t, tx["refund_of_id"], nil)
		}
	}

	// Re-importing exported CSV into a fresh database (after f assertions finish so shared PG DSN is unaffected).
	f2 := setup(t)
	bank2 := objID(f2.create("/accounts", object{"name": "招行", "type": "bank", "initial_balance_cents": 100000}))
	card2 := objID(f2.create("/accounts", object{"name": "信用卡", "type": "credit", "initial_balance_cents": 0, "credit_limit_cents": 500000}))
	csvLines := strings.Split(strings.TrimSpace(csvRes), "\n")
	for i := 1; i < len(csvLines); i++ {
		cols := strings.Split(csvLines[i], ",")
		if cols[3] == fmt.Sprint(bank) {
			cols[3] = fmt.Sprint(bank2)
		} else if cols[3] == fmt.Sprint(card) {
			cols[3] = fmt.Sprint(card2)
		}
		csvLines[i] = strings.Join(cols, ",")
	}
	csvForFresh := strings.Join(csvLines, "\n")
	dryRes := f2.request("POST", "/transactions/import/csv", object{"csv_content": csvForFresh, "default_account_id": bank2, "dry_run": true}, 200, "")
	eq(t, dryRes["ready_count"], 4)
	eq(t, dryRes["skipped"], 0)
	impRes := f2.request("POST", "/transactions/import/csv", object{"csv_content": csvForFresh, "default_account_id": bank2}, 200, "")
	eq(t, impRes["imported"], 4)
	eq(t, impRes["skipped"], 0)
	f2Txs := f2.get("/transactions?month=2026-12")
	eq(t, f2Txs["income_cents"], 500000)
	eq(t, f2Txs["expense_cents"], 20000)
	// Reject invalid exclude_from_stats value and dangling refund_of_tx_id cleanly as row errors.
	badCSV := "occurred_on,type,amount_cents,account_id,to_account_id,category_id,remark,tags,external_source,external_ref,exclude_from_stats,tx_id,refund_of_tx_id\n" +
		fmt.Sprintf("2026-12-09,expense,100,%d,,,badbool,[],,,maybe,91,\n", bank2) +
		fmt.Sprintf("2026-12-09,income,100,%d,,,orphanref,[],,,false,92,999999\n", bank2)
	badRes := f2.request("POST", "/transactions/import/csv", object{"csv_content": badCSV, "default_account_id": bank2}, 200, "")
	eq(t, badRes["imported"], 0)
	eq(t, badRes["skipped"], 2)
}

func TestBatchUpdateAndAllHistoryAmountFilter(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	a1 := objID(f.create("/accounts", object{"name": "储蓄卡", "type": "bank", "initial_balance_cents": 100000}))
	a2 := objID(f.create("/accounts", object{"name": "微信钱包", "type": "wallet", "initial_balance_cents": 50000}))
	expCats := rows(f.get("/categories?type=expense"))
	c1 := objID(expCats[0].(object))
	c2 := objID(expCats[1].(object))

	t1 := objID(f.create("/transactions", object{"type": "expense", "amount_cents": 12000, "account_id": a1, "category_id": c1, "occurred_on": "2025-11-10", "remark": "去年外套", "tags": []string{"旧标签"}}))
	t2 := objID(f.create("/transactions", object{"type": "expense", "amount_cents": 35000, "account_id": a1, "category_id": c1, "occurred_on": "2026-12-10", "remark": "大额耳机", "tags": []string{"旧标签", "数码"}}))
	tInc := objID(f.create("/transactions", object{"type": "income", "amount_cents": 50000, "account_id": a1, "occurred_on": "2026-12-11", "remark": "奖金"}))

	// Mixed type category update must reject and roll back cleanly.
	f.request("POST", "/transactions/batch-update", object{"ids": []int64{t1, tInc}, "base_versions": transactionVersions(f), "category_id": c2}, 400, "")

	// Valid batch update: move account, switch category, add/remove tags, exclude from stats.
	res := f.request("POST", "/transactions/batch-update", object{
		"ids":                []int64{t1, t2},
		"base_versions":      transactionVersions(f),
		"account_id":         a2,
		"category_id":        c2,
		"add_tags":           []string{"整理", "数码"},
		"remove_tags":        []string{"旧标签"},
		"exclude_from_stats": true,
	}, 200, "")
	eq(t, res["updated"], 2)

	accs := rows(f.get("/accounts"))
	eq(t, accs[0].(object)["balance_cents"], 150000) // 100000 + 50000
	eq(t, accs[1].(object)["balance_cents"], 3000)   // 50000 - 12000 - 35000

	// All-history search (no month param) + amount range filter.
	f.request("GET", "/transactions?min_amount_cents=50000&max_amount_cents=10000", nil, 400, "")
	filtered := rows(f.get("/transactions?min_amount_cents=20000&max_amount_cents=40000"))
	eq(t, len(filtered), 1)
	eq(t, objID(filtered[0].(object)), t2)
	eq(t, filtered[0].(object)["exclude_from_stats"], true)
	eq(t, filtered[0].(object)["category_id"], c2)
	eq(t, filtered[0].(object)["tags"], []any{"数码", "整理"})

	// Cross-year search finds 2025 item without specifying month.
	old := rows(f.get("/transactions?q=外套"))
	eq(t, len(old), 1)
	eq(t, objID(old[0].(object)), t1)
	eq(t, old[0].(object)["tags"], []any{"整理", "数码"})

	// Mixed type clear_category must be rejected.
	f.request("POST", "/transactions/batch-update", object{"ids": []int64{t1, tInc}, "base_versions": transactionVersions(f), "clear_category": true}, 400, "")
}

func TestRefundEdgeCasesBackupAndCrossMonthCategories(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	bank := objID(f.create("/accounts", object{"name": "储蓄卡", "type": "bank", "initial_balance_cents": 0}))
	cats := rows(f.get("/categories?type=expense"))
	catA := objID(cats[0].(object))
	catB := objID(cats[1].(object))
	f.request("PUT", "/budgets/monthly", object{"month": "2026-12", "limit_cents": 10000}, 200, "")

	// Earlier income linked via PUT to later expense -> refund ID < original expense ID.
	earlyInc := objID(f.create("/transactions", object{"type": "income", "amount_cents": 50, "account_id": bank, "occurred_on": "2026-12-02", "remark": "跨月退款"}))
	origExp := objID(f.create("/transactions", object{"type": "expense", "amount_cents": 100, "account_id": bank, "category_id": catA, "occurred_on": "2026-11-28", "remark": "上月A类"}))
	f.request("PUT", fmt.Sprintf("/transactions/%d", earlyInc), object{
		"type": "income", "amount_cents": 50, "account_id": bank, "refund_of_id": origExp, "occurred_on": "2026-12-02", "remark": "跨月退款",
	}, 200, "")

	// Overflow guard: existing(50) + MaxInt64 must return 400, not wrap int64.
	f.request("POST", "/transactions", object{
		"type": "income", "amount_cents": int64(math.MaxInt64), "account_id": bank, "refund_of_id": origExp, "occurred_on": "2026-12-03",
	}, 400, "")

	// Widget budget clamps negative monthly net expense to 0.
	onlyRefundBundle := f.get("/widgets/bundle?month=2026-12")
	eq(t, onlyRefundBundle["month_expense_cents"], -50)
	eq(t, onlyRefundBundle["budget"].(object)["spent_cents"], 0)
	eq(t, onlyRefundBundle["budget"].(object)["usage_percent"], 0)

	// Cross-month negative category net keeps total aligned with overview.
	f.create("/transactions", object{"type": "expense", "amount_cents": 80, "account_id": bank, "category_id": catB, "occurred_on": "2026-12-05", "remark": "本月B类"})
	ov := f.get("/analytics/overview?period=month&value=2026-12")
	eq(t, ov["expense_cents"], 30)
	catResp := f.get("/analytics/categories?period=month&value=2026-12&type=expense")
	eq(t, catResp["total_cents"], 30)
	catRows := rows(catResp)
	eq(t, len(catRows), 2)
	eq(t, catRows[0].(object)["amount_cents"], 80)
	eq(t, catRows[0].(object)["percent"], 100)
	eq(t, catRows[1].(object)["amount_cents"], -50)
	eq(t, catRows[1].(object)["percent"], 0)

	// Backup restore handles refund_id < orig_id without FK failure.
	snap := f.get("/backup/export")
	f.request("POST", "/backup/restore", snap, 200, "")

	// Tampered backup with refund having category_id or exceeding original must return 400.
	txList := snap["data"].(object)["transactions"].([]any)
	for _, raw := range txList {
		row := raw.(object)
		if objID(row) == earlyInc {
			row["category_id"] = catA
		}
	}
	f.request("POST", "/backup/restore", snap, 400, "")
	for _, raw := range txList {
		row := raw.(object)
		if objID(row) == earlyInc {
			row["category_id"] = nil
			row["amount_cents"] = 101
		}
	}
	f.request("POST", "/backup/restore", snap, 400, "")
}
