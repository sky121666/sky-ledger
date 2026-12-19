package main

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"personal-ledger/internal/platform/config"
	"personal-ledger/internal/platform/db"
	. "personal-ledger/internal/platform/httpx"
	"strings"
	"testing"
	"time"
)

type fixture struct {
	t      *testing.T
	r      http.Handler
	token  string
	cookie *http.Cookie
}

func (f *fixture) request(method, path string, b M, status int, key string) M {
	f.t.Helper()
	body := ""
	if b != nil {
		body = JSON(b)
	}
	r := httptest.NewRequest(method, "/api/v1"+path, strings.NewReader(body))
	if f.token != "" {
		r.Header.Set("Authorization", "Bearer "+f.token)
	} else if f.cookie != nil {
		r.AddCookie(f.cookie)
	}
	r.Header.Set("Idempotency-Key", key)
	w := httptest.NewRecorder()
	f.r.ServeHTTP(w, r)
	if w.Code != status {
		f.t.Fatalf("%s %s: got %d want %d %s", method, path, w.Code, status, w.Body.String())
	}
	if cookies := w.Result().Cookies(); len(cookies) > 0 {
		f.cookie = cookies[0]
	}
	return Decode(w.Body.String())
}
func (f *fixture) get(path string) M { f.t.Helper(); return f.request("GET", path, nil, 200, "") }
func (f *fixture) create(path string, b M) M {
	f.t.Helper()
	return f.request("POST", path, b, 201, "")
}
func setup(t *testing.T) *fixture {
	d, e := db.Open(t.TempDir() + "/test.db")
	if e != nil {
		t.Fatal(e)
	}
	t.Cleanup(func() { d.Close() })
	cfg := config.Load()
	cfg.Mode = "test"
	f := &fixture{t: t, r: router(d, cfg)}
	b := M{"username": "Sky", "password": "abcdef"}
	f.token = Str(f.create("/auth/init", b)["token"])
	return f
}
func eq(t *testing.T, v, w any) {
	t.Helper()
	if JSON(v) != JSON(w) {
		t.Fatalf("got %s want %s", JSON(v), JSON(w))
	}
}
func rows(m M) []any { return m["items"].([]any) }
func TestInit(t *testing.T) {
	f := setup(t)
	if !f.cookie.HttpOnly || f.cookie.SameSite != http.SameSiteLaxMode || f.cookie.Name != "ledger_session" {
		t.Fatal("cookie")
	}
	f.token = ""
	eq(t, f.get("/auth/profile")["username"], "Sky")
	eq(t, len(rows(f.get("/categories"))), 11)
	eq(t, rows(f.get("/categories"))[0].(M)["icon"], "utensils")
	eq(t, f.get("/auth/preferences"), Decode(`{"theme":"stone","color_mode":"light","accent":"emerald","brand_mode":"both","brand_title":"个人账本","nav_mode":"top","hide_amounts":false,"bento_widgets":["monthly_flow","budget","spending","recent","net_worth","accounts"]}`))
	f.request("POST", "/auth/init", M{}, 409, "")
	f.cookie = nil
	f.request("GET", "/accounts", nil, 401, "")
}
func (f *fixture) account(typ string, n int64) {
	f.create("/accounts", M{"name": typ, "type": typ, "initial_balance_cents": n})
}
func tx(typ string, n int64, date string) M {
	return M{"type": typ, "amount_cents": n, "account_id": 1, "occurred_on": date, "remark": "备注"}
}
func TestLedger(t *testing.T) {
	f := setup(t)
	f.account("cash", 0)
	f.account("bank", 0)
	f.account("credit", 101)
	b := tx("expense", 101, "2026-05-02")
	b["category_id"] = 1
	first := f.request("POST", "/transactions", b, 201, "a")
	eq(t, f.request("POST", "/transactions", b, 201, "a"), first)
	f.create("/transactions", tx("income", 301, "2026-05-01"))
	logs := rows(f.get("/accounts/logs?account_id=1"))
	eq(t, len(logs), 2)
	eq(t, logs[0].(M)["balance_after_cents"], 200)
	eq(t, logs[1].(M)["balance_after_cents"], 301)
	eq(t, logs[0].(M)["remark"], "备注")
	eq(t, f.get("/net-worth")["net_assets_cents"], 99)
	b = tx("transfer", 151, "2026-05-03")
	b["to_account_id"] = 2
	f.request("PUT", "/transactions/1", b, 200, "")
	balances := func(x, y int) {
		a := rows(f.get("/accounts"))
		eq(t, a[0].(M)["balance_cents"], x)
		eq(t, a[1].(M)["balance_cents"], y)
	}
	balances(150, 151)
	f.request("DELETE", "/transactions/1", nil, 200, "")
	balances(301, 0)
	f.request("DELETE", "/accounts/1", nil, 409, "")
	b["to_account_id"] = 3
	b["amount_cents"] = 101
	f.create("/transactions", b)
	eq(t, rows(f.get("/accounts"))[2].(M)["balance_cents"], 0)
	f.request("POST", "/accounts/1/adjust", M{"target_balance_cents": 333, "occurred_on": "2026-05-04", "remark": "盘点"}, 200, "")
	eq(t, rows(f.get("/accounts/logs"))[0].(M)["balance_after_cents"], 333)
}
func TestInventory(t *testing.T) {
	f := setup(t)
	for i, d := range []int{-1, 0, 7, 8} {
		r := f.create("/inventory/items", M{"name": "牛奶", "needs_restock": true, "initial_batch": M{"quantity": 1, "expires_on": time.Now().AddDate(0, 0, d).Format(time.DateOnly)}})
		eq(t, r["urgency_status"], []string{"expired", "expiring_soon", "expiring_soon", "future"}[i])
	}
	r := f.request("POST", "/inventory/items/1/restock", M{"quantity": 2}, 200, "")
	eq(t, r["needs_restock"], false)
	eq(t, r["total_quantity"], 3)
	eq(t, f.get("/widgets/bundle")["alerts"].(M)["expiring_soon_count"], 2)
}
func TestLocal(t *testing.T) {
	f := setup(t)
	for _, s := range []string{"昨天午餐12.34元", "前天工资到账12.34", "5月3日转账12.34元"} {
		r := f.request("POST", "/ai/quick-entry", M{"text": s}, 200, "")
		eq(t, r["source"], "local")
		d := r["draft"].(M)
		eq(t, d["amount_cents"], 1234)
		if strings.Contains(s, "午餐") {
			eq(t, d["suggested_category_name"], "餐饮")
			eq(t, d["occurred_on"], time.Now().AddDate(0, 0, -1).Format(time.DateOnly))
		} else if strings.Contains(s, "工资") {
			eq(t, d["type"], "income")
		} else {
			eq(t, d["type"], "transfer")
			eq(t, d["occurred_on"], fmt.Sprintf("%d-05-03", time.Now().Year()))
		}
	}
}
func TestSnapshot(t *testing.T) {
	f := setup(t)
	f.account("cash", 100)
	today := time.Now().Format(time.DateOnly)
	f.create("/transactions", tx("income", 10000, today))
	b := tx("expense", 3425, today)
	b["category_id"] = 1
	f.create("/transactions", b)
	f.request("PUT", "/budgets/monthly", M{"month": today[:7], "limit_cents": 4000}, 200, "")
	r := f.get("/widgets/bundle")
	eq(t, r["savings_rate_bps"], 6575)
	eq(t, r["month_balance_cents"], 6575)
	eq(t, r["today_expense_cents"], 3425)
	eq(t, r["budget"].(M)["status"], "near")
	eq(t, len(r["sparkline_7d"].([]any)), 7)
	eq(t, r["net_worth"].(M)["net_assets_cents"], 6675)
	f.create("/ai/providers", M{"name": "test", "model": "test", "api_key": "secret-test-value", "base_url": "https://example.invalid"})
	backup := f.get("/backup/export")
	if strings.Contains(JSON(backup), "secret-test-value") {
		t.Fatal("leak")
	}
	f.request("DELETE", "/transactions/2", nil, 200, "")
	f.request("POST", "/backup/restore", backup, 200, "")
	eq(t, f.get("/backup/export")["data"], backup["data"])
	eq(t, rows(f.get("/ai/providers"))[0].(M)["has_api_key"], true)
	backup["data"].(M)["accounts"].([]any)[0].(M)["balance_cents"] = 0
	f.request("POST", "/backup/restore", backup, 400, "")
	eq(t, f.get("/net-worth")["net_assets_cents"], 6675)
}
func TestPaidCreditEdit(t *testing.T) {
	f := setup(t)
	f.account("credit", 0)
	f.account("bank", 100)
	b := tx("expense", 100, "2026-06-01")
	f.create("/transactions", b)
	p := tx("transfer", 100, "2026-06-02")
	p["account_id"] = 2
	p["to_account_id"] = 1
	f.create("/transactions", p)
	b["remark"] = "已结清"
	f.request("PUT", "/transactions/1", b, 200, "")
	eq(t, f.get("/net-worth")["total_liabilities_cents"], 0)
	f.request("DELETE", "/transactions/1", nil, 400, "")
	f.request("POST", "/transactions/batch-delete", M{"ids": []int{1, 2}}, 200, "")
}
func TestPayments(t *testing.T) {
	f := setup(t)
	f.account("bank", 1000)
	f.account("loan", 500)
	f.create("/liabilities/plans", M{"name": "分期", "account_id": 2, "total_cents": 500, "installment_cents": 250, "total_periods": 2, "next_due_date": "2026-01-31"})
	r := f.request("POST", "/liabilities/plans/1/pay", M{"amount_cents": 250, "from_account_id": 1, "occurred_on": "2026-01-30", "remark": "首期"}, 200, "")
	eq(t, r["next_due_date"], "2026-02-28")
	eq(t, f.get("/net-worth")["net_assets_cents"], 500)
	f.create("/liabilities/lendings", M{"direction": "lent", "counterparty": "A", "principal_cents": 123})
	f.request("POST", "/liabilities/lendings/1/repay", M{"amount_cents": 123, "account_id": 1, "occurred_on": "2026-02-02", "remark": "结清"}, 200, "")
	r = rows(f.get("/accounts/logs"))[0].(M)
	eq(t, r["occurred_on"], "2026-02-02")
	eq(t, r["remark"], "结清")
	eq(t, r["balance_after_cents"], 873)
}
