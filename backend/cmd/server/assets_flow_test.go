package main

import (
	"maps"
	"testing"
)

const (
	assetsOne   = "/assets?account_id=1"
	assetFX     = "/assets/fx"
	assetTrades = "/assets/trades"
	assetRates  = "/assets/rates"
	assetDate   = "2024-03-04"
)

func testQuote() object {
	return object{"currency": "usd", "rate_on": "2024-03-01", "rate_e8": 725000000, "source": "柜台"}
}

func testFX(kind string, v int) object {
	return object{"kind": kind, "account_id": 1, "rate_id": 1, "rate_version": 1, "original_cents": 102, "version": v, "occurred_on": assetDate}
}

func testTrade(kind string, v int) object {
	return object{"kind": kind, "symbol": "sky", "price_cents": 1000, "quantity_micros": 2500000, "fee_cents": 10,
		"account_id": 1, "cash_account_id": 2, "version": v, "occurred_on": assetDate}
}

func TestAssetsLockedFX(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("bank", 10000)
	quote := testQuote()
	for k, bad := range (object{"currency": "CNY", "rate_on": "2024-02-31", "source": "  ", "rate_e8": 0}) {
		q := maps.Clone(quote)
		q[k] = bad
		f.request("POST", assetRates, q, 400, "")
	}
	eq(t, f.create(assetRates, quote)["currency"], "USD")
	eq(t, f.get(assetRates)["base_currency"], "CNY")
	expense := testFX("expense", 0)
	expense["category_id"], expense["remark"] = 1, "外地午餐"
	entry := f.create(assetFX, expense)
	eq(t, entry["amount_cents"], 740) // 739.5 cents, rounded once
	eq(t, entry["transaction_id"], 1)
	eq(t, f.get("/transactions")["expense_cents"], 740)
	checkFlowBalance(f, 9260, 1)
	const path = assetRates + "/1"
	quote["version"], quote["rate_e8"], quote["source"] = 1, 750000000, "收盘"
	eq(t, f.request("PUT", path, quote, 200, "")["version"], 2)
	f.request("PUT", path, quote, 409, "")
	f.request("POST", assetFX, testFX("income", 1), 409, "")
	income := testFX("income", 1)
	income["rate_version"] = 2
	eq(t, f.create(assetFX, income)["amount_cents"], 765)
	f.request("DELETE", path+"?version=1", nil, 409, "")
	f.request("DELETE", path+"?version=2", nil, 200, "")
	eq(t, len(rows(f.get(assetRates))), 0)
	eq(t, f.get(assetsOne)["entries"].([]any)[1], entry)
	eq(t, f.get("/transactions")["income_cents"], 765)
	eq(t, f.get("/net-worth")["net_assets_cents"], 10025)
	f.request("DELETE", "/transactions/1", nil, 409, "")
	f.request("PUT", "/transactions/1", tx("expense", 741, assetDate), 409, "")
	f.request("PUT", "/transactions/1", tx("expense", 740, assetDate), 200, "")
	eq(t, f.get("/transactions/1/history")["total"], 2)
	eq(t, f.get(assetsOne)["entries"].([]any)[1].(object)["remark"], "备注")
	eq(t, f.get("/net-worth")["net_assets_cents"], 10025)
}

func TestAssetsConversion(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("wallet", 0)
	f.account("bank", 100000)
	f.create(assetRates, testQuote())
	exchange := testFX("exchange", 0)
	exchange["cash_account_id"], exchange["original_cents"] = 2, 2000
	eq(t, f.create(assetFX, exchange)["amount_cents"], 14500)
	eq(t, f.get("/net-worth")["net_assets_cents"], 100000)
	r := testQuote()
	r["source"], r["rate_e8"] = "结汇", 750000000
	f.create(assetRates, r)
	redeem := testFX("redeem", 1)
	redeem["rate_id"], redeem["cash_account_id"], redeem["original_cents"] = 2, 2, 2001
	f.request("POST", assetFX, redeem, 400, "")
	redeem["original_cents"] = 1000
	eq(t, f.create(assetFX, redeem)["adjustment_cents"], 250)
	eq(t, f.get(assetsOne)["balances"].(object)["USD"], object{"currency": "USD", "original_cents": 1000, "cost_cents": 7250, "realized_cents": 250, "updated_on": assetDate})
	redeem["version"] = 2
	f.create(assetFX, redeem)
	eq(t, f.get("/net-worth")["net_assets_cents"], 100500)
	checkFlowBalance(f, 0, 5)
	eq(t, f.get("/transactions")["income_cents"], 0)
	eq(t, f.get("/transactions")["expense_cents"], 0)
	eq(t, len(rows(f.get("/transactions?type=transfer"))), 3)
}

func TestAssetsPortfolio(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("investment", 0)
	f.account("bank", 100000)
	buy := testTrade("buy", 0)
	eq(t, f.create(assetTrades, buy)["amount_cents"], 2510)
	f.request("POST", assetTrades, buy, 409, "")
	eq(t, f.get("/net-worth")["net_assets_cents"], 99990)
	price := object{"account_id": 1, "kind": "price", "symbol": "SKY", "price_cents": 1200, "occurred_on": "2024-03-05", "version": 1}
	eq(t, f.create(assetTrades, price)["transaction_id"], nil)
	eq(t, f.get("/net-worth")["net_assets_cents"], 100490)
	sell := testTrade("sell", 2)
	sell["quantity_micros"], sell["price_cents"], sell["fee_cents"] = 1000000, 1300, 5
	f.request("POST", assetTrades, sell, 400, "")
	sell["occurred_on"] = "2024-03-06"
	eq(t, f.create(assetTrades, sell)["amount_cents"], 1295)
	summary := f.get(assetsOne)
	p := summary["positions"].(object)["SKY"].(object)
	eq(t, p["quantity_micros"], 1500000)
	eq(t, p["valued_on"], "2024-03-06")
	eq(t, summary["totals"], object{"market_cents": 1950, "cost_cents": 1506, "realized_cents": 291, "unrealized_cents": 444, "fees_cents": 15})
	eq(t, f.get("/net-worth")["net_assets_cents"], 100735)
	eq(t, rows(f.get("/accounts"))[0].(object)["balance_cents"], 1950)
	eq(t, f.get("/transactions")["income_cents"], 0)
	eq(t, f.get("/transactions")["expense_cents"], 0)
	f.request("DELETE", "/transactions/2", nil, 409, "")
	sell["version"], sell["quantity_micros"] = 3, 1500001
	f.request("POST", assetTrades, sell, 400, "")
	sell["quantity_micros"] = 1500000
	op := flowWrite{"POST", assetTrades, sell}
	ok, conflict := raceFlowWrites(f, op, op)
	if conflict.Code == 201 {
		ok, conflict = conflict, ok
	}
	eq(t, ok.Code, 201)
	eq(t, conflict.Code, 409)
	eq(t, f.get(assetsOne)["totals"], object{"market_cents": 0, "cost_cents": 0, "realized_cents": 730, "unrealized_cents": 0, "fees_cents": 20})
	eq(t, f.get("/net-worth")["net_assets_cents"], 100730)
	eq(t, f.get("/transactions")["total"], 3)
}

func TestAssetsRejectAndRestore(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("investment", 0)
	f.account("cash", 100000)
	f.account("credit", 0)
	f.create(assetRates, testQuote())
	for k, bad := range (object{"occurred_on": "2024-01-01", "original_cents": 9007199254740991, "version": nil, "cash_account_id": 1}) {
		b := testFX("expense", 0)
		b[k] = bad
		f.request("POST", assetFX, b, 400, "")
	}
	for k, bad := range (object{"price_cents": 9007199254740991, "symbol": " ", "version": nil, "quantity_micros": -1, "cash_account_id": 3, "fee_cents": 100001}) {
		b := testTrade("buy", 0)
		b[k] = bad
		f.request("POST", assetTrades, b, 400, "")
	}
	eq(t, f.get("/transactions")["total"], 0)
	f.create(assetTrades, testTrade("buy", 0))
	f.create(assetFX, testFX("income", 0))
	snap := f.get("/backup/export")
	before := f.get(assetsOne)
	f.request("POST", "/backup/clear-data", object{}, 200, "")
	eq(t, len(rows(f.get(assetRates))), 0)
	f.request("POST", "/backup/restore", snap, 200, "")
	eq(t, f.get(assetsOne), before)
	for table, bad := range map[string]object{"asset_rates": {"currency": "CNY"}, "asset_events": {"quantity_micros": 1}, "asset_fx": {"rate_e8": 12345}} {
		patch := Decode(JSON(snap))
		maps.Copy(patch["data"].(object)[table].([]any)[0].(object), bad)
		f.request("POST", "/backup/restore", patch, 400, "")
		eq(t, f.get(assetsOne), before)
	}
}
