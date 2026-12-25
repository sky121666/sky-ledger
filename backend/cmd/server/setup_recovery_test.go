package main

import (
	"net/http/httptest"
	"strings"
	"testing"
)

func TestSetupAccountRetry(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	body := object{"name": "常用储蓄卡", "type": "bank", "initial_balance_cents": 10000}
	first := f.request("POST", "/accounts", body, 201, "setup-1")
	// The first response was lost. Retrying must not double the opening balance.
	eq(t, f.request("POST", "/accounts", body, 201, "setup-1"), first)
	eq(t, f.get("/net-worth")["net_assets_cents"], 10000)
	body["initial_balance_cents"] = 20000
	f.request("POST", "/accounts", body, 409, "setup-1")
	f.request("POST", "/accounts", body, 400, strings.Repeat("x", 129))
	f.request("POST", "/accounts", body, 201, "setup-2")
	f.create("/accounts", body)
	items := rows(f.get("/accounts"))
	eq(t, len(items), 3)
	eq(t, items[0], first)
	eq(t, f.get("/net-worth")["net_assets_cents"], 50000)
	// Transaction keys have an independent namespace.
	f.request("POST", "/transactions", tx("expense", 100, "2026-06-01"), 201, "setup-1")
	body["initial_balance_cents"] = 10000
	replayed := f.request("POST", "/accounts", body, 201, "setup-1")
	eq(t, replayed["balance_cents"], 9900)
	eq(t, len(rows(f.get("/accounts"))), 3)
	backup := f.get("/backup/export")
	f.request("POST", "/backup/restore", backup, 200, "")
	eq(t, f.request("POST", "/accounts", body, 201, "setup-1"), replayed)
}

func TestSetupAccountClaimRollbackAndDelete(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	body := object{"name": "信用卡", "type": "credit", "initial_balance_cents": -1}
	f.request("POST", "/accounts", body, 400, "setup")
	body["initial_balance_cents"] = 1
	a := f.request("POST", "/accounts", body, 201, "setup")
	f.request("DELETE", "/accounts/"+JSON(a["id"]), nil, 200, "")
	f.request("POST", "/accounts", body, 409, "setup")
	eq(t, len(rows(f.get("/accounts"))), 0)
	// A restore may reset the sequence, allowing a different account to
	// reuse a deleted ID. The old receipt must stay retired.
	backup := f.get("/backup/export")
	a["name"] = "后建的另一张卡"
	backup["data"].(object)["accounts"] = []any{a}
	f.request("POST", "/backup/restore", backup, 200, "")
	f.request("POST", "/accounts", body, 409, "setup")
	eq(t, rows(f.get("/accounts"))[0], a)
}

func TestSetupConcurrentAccountRetry(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	const n = 6
	out := make(chan *httptest.ResponseRecorder, n)
	for range n {
		go func() {
			req := httptest.NewRequest("POST", "/api/v1/accounts", strings.NewReader(`{"name":"卡","type":"bank","initial_balance_cents":10000}`))
			req.Header.Set("Authorization", "Bearer "+f.token)
			req.Header.Set("Idempotency-Key", "setup")
			rec := httptest.NewRecorder()
			f.r.ServeHTTP(rec, req)
			out <- rec
		}()
	}
	for range n {
		rec := <-out
		if rec.Code != 201 {
			t.Errorf("unexpected response %d %s", rec.Code, rec.Body.String())
		}
	}
	eq(t, len(rows(f.get("/accounts"))), 1)
	eq(t, f.get("/net-worth")["net_assets_cents"], 10000)
}

func TestSetupSeedDemoRejectsNonemptyLedger(t *testing.T) {
	allowParallel(t)
	for name, prepare := range map[string]func(*fixture){
		"archived": func(f *fixture) {
			f.account("cash", 10000)
			f.request("PUT", "/accounts/1", object{"is_archived": true}, 200, "")
		},
		"transaction": func(f *fixture) {
			f.account("cash", 10000)
			f.create("/transactions", tx("expense", 1850, "2026-06-01"))
		},
		"budget": func(f *fixture) {
			f.request("PUT", "/budgets/monthly", object{"month": "2026-06", "limit_cents": 50000}, 200, "")
		},
		"tag":      func(f *fixture) { f.create("/tags", object{"name": "日常"}) },
		"category": func(f *fixture) { f.create("/categories", object{"name": "自定义", "type": "expense"}) },
	} {
		t.Run(name, func(t *testing.T) {
			f := setup(t)
			prepare(f)
			before := f.get("/backup/export")["data"]
			f.request("POST", "/backup/seed-demo", object{}, 409, "")
			eq(t, f.get("/backup/export")["data"], before)
		})
	}
}
