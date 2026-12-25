package main

import (
	"testing"

	"sky-ledger/internal/modules/accounts"
	"sky-ledger/internal/platform/config"
	"sky-ledger/internal/platform/db"
)

func TestAnalyticsBatch2ANetWorth(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("bank", 1000)
	f.account("credit", 200)
	f.account("cash", 900)
	f.account("wallet", 50)
	f.create("/transactions", tx("income", 100, "2024-01-31"))
	b := tx("expense", 80, "2024-02-01")
	b["account_id"] = 2
	b["exclude_from_stats"] = true
	f.create("/transactions", b)
	b = tx("transfer", 60, "2024-02-02")
	b["to_account_id"] = 2
	f.create("/transactions", b)
	b = tx("income", 500, "2024-02-02")
	b["account_id"] = 3
	f.create("/transactions", b)
	f.request("PUT", "/accounts/3", object{"is_archived": true}, 200, "")
	h := f.get("/analytics/net-worth-history?period=month&value=2024-02")
	eq(t, h["period"], "month")
	eq(t, h["value"], "2024-02")
	eq(t, h["start_net_cents"], 950)
	eq(t, h["change_cents"], -80)
	eq(t, h["end_net_cents"], 870)
	eq(t, len(rows(h)), 29)
	eq(t, rows(h)[0], object{"label": "2024-02-01", "assets_cents": 1150, "liabilities_cents": 280, "net_assets_cents": 870})
	eq(t, rows(h)[1], object{"label": "2024-02-02", "assets_cents": 1090, "liabilities_cents": 220, "net_assets_cents": 870})
	eq(t, rows(h)[28].(object)["net_assets_cents"], f.get("/net-worth")["net_assets_cents"])
	y := f.get("/analytics/net-worth-history?period=year&value=2024")
	eq(t, len(rows(y)), 12)
	eq(t, y["start_net_cents"], 850)
	eq(t, rows(y)[0].(object)["net_assets_cents"], 950)
	eq(t, rows(y)[1].(object)["label"], "2024-02")
	eq(t, y["end_net_cents"], 870)
	trend := rows(f.get("/analytics/trend?value=2024-02"))
	eq(t, trend[0].(object)["tx_count"], 1)
	eq(t, trend[1].(object)["tx_count"], 2)
	eq(t, trend[2].(object)["tx_count"], 0)
	eq(t, rows(f.get("/analytics/trend?period=year&value=2024"))[1].(object)["tx_count"], 3)
}

func TestAnalyticsBatch2AAccountNet(t *testing.T) {
	allowParallel(t)
	d, e := db.Open(":memory:")
	if e != nil {
		t.Fatal(e)
	}
	defer d.Close()
	cfg := config.Load()
	cfg.Mode = "test"
	f := &fixture{t: t, r: router(d, cfg)}
	f.token = Str(f.create("/auth/init", object{"username": "Sky", "password": "abcdef"})["token"])
	f.account("cash", 900)
	f.account("loan", 80)
	f.create("/transactions", tx("expense", 70, "2024-03-31"))
	n, e := accounts.Net(d.RO, false)
	if e != nil {
		t.Fatal(e)
	}
	eq(t, rows(f.get("/analytics/net-worth-history?value=2024-03"))[30].(object)["net_assets_cents"], n.NetAssetsCents)
}

func TestAnalyticsBatch2ATags(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("bank", 10000)
	add := func(typ string, n int64, date string, orig int64, exclude bool, tags ...string) int64 {
		t.Helper()
		b := tx(typ, n, date)
		b["tags"] = tags
		b["exclude_from_stats"] = exclude
		if orig != 0 {
			b["refund_of_id"] = orig
		}
		return objID(f.create("/transactions", b))
	}
	old := add("expense", 100, "2024-01-31", 0, false, "old")
	add("income", 10, "2024-02-01", old, false)
	add("income", 10, "2024-02-01", old, false, " ")
	add("income", 10, "2024-02-01", old, false, "\t")
	id := add("expense", 400, "2024-02-01", 0, false, "a", "b", " a\t", " ", "\t")
	add("income", 100, "2024-02-02", id, false)
	add("income", 50, "2024-02-02", id, false, "b")
	add("expense", 100, "2024-02-02", 0, true, "a")
	add("income", 500, "2024-02-03", 0, false, "pay", "pay")
	add("income", 300, "2024-02-03", 0, true, "pay")
	zero := add("expense", 10, "2024-02-04", 0, false, "zero")
	add("income", 10, "2024-02-04", zero, false)
	path := "/analytics/tags?period=month&value=2024-02&type="
	eq(t, f.get(path+"expense"), object{"total_cents": 520, "items": []object{
		{"tag": "a", "amount_cents": 300, "tx_count": 1, "percent": 54.5},
		{"tag": "b", "amount_cents": 250, "tx_count": 1, "percent": 45.4},
		{"tag": "old", "amount_cents": -30, "tx_count": 0, "percent": 0},
	}})
	eq(t, len(rows(f.get("/transactions?tag=old"))), 4)
	eq(t, f.get(path+"income"), object{"total_cents": 500, "items": []object{
		{"tag": "pay", "amount_cents": 500, "tx_count": 1, "percent": 100},
	}})
	eq(t, f.get("/analytics/tags?period=year&value=2024&type=expense")["total_cents"], 620)
	f.request("GET", path+"transfer", nil, 400, "")
}

func TestAnalyticsBatch2AEmptyAndArchived(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("bank", 5000)
	f.create("/transactions", tx("expense", 100, "2024-02-01"))
	f.request("PUT", "/accounts/1", object{"is_archived": true}, 200, "")
	h := f.get("/analytics/net-worth-history?period=month&value=2024-02")
	eq(t, h["start_net_cents"], 0)
	eq(t, h["end_net_cents"], 0)
	eq(t, h["change_cents"], 0)
	for _, raw := range rows(h) {
		eq(t, raw.(object)["net_assets_cents"], 0)
	}
	eq(t, f.get("/analytics/tags?period=month&value=2024-02&type=expense"), object{"total_cents": 0, "items": []object{}})
}

func TestUncategorizedExpenseFilter(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("bank", 10000)
	f.account("cash", 0)
	expense := tx("expense", 500, "2024-02-01")
	id := objID(f.create("/transactions", expense))
	expense["category_id"] = 1
	classified := objID(f.create("/transactions", expense))
	refund := tx("income", 120, "2024-02-02")
	refund["refund_of_id"] = id
	refundID := objID(f.create("/transactions", refund))
	refund["refund_of_id"] = classified
	f.create("/transactions", refund)
	f.create("/transactions", tx("income", 300, "2024-02-03"))
	transfer := tx("transfer", 100, "2024-02-03")
	transfer["to_account_id"] = 2
	f.create("/transactions", transfer)

	const path = "/transactions?category_id="
	result := f.get(path + "0&type=expense")
	eq(t, result["total"], 2)
	eq(t, result["expense_cents"], 380)
	eq(t, result["income_cents"], 0)
	eq(t, rows(result)[0].(object)["id"], refundID)
	eq(t, rows(result)[1].(object)["id"], id)
	eq(t, f.get(path + "0")["total"], 3)
	eq(t, f.get(path + "1&type=expense")["total"], 1)
	for _, invalid := range []string{"-1", "abc"} {
		f.request("GET", path+invalid, nil, 400, "")
	}
}
