package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"sky-ledger/internal/platform/config"
	"sky-ledger/internal/platform/db"

	"github.com/gin-gonic/gin"
)

func init() {
	gin.SetMode(gin.TestMode)
}

func allowParallel(t *testing.T) {
	t.Helper()
	if os.Getenv("LEDGER_TEST_POSTGRES_DSN") == "" {
		t.Parallel()
	}
}

type fixture struct {
	t      *testing.T
	r      http.Handler
	token  string
	cookie *http.Cookie
}

func (f *fixture) request(method, path string, b object, status int, key string) object {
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

func (f *fixture) get(path string) object { f.t.Helper(); return f.request("GET", path, nil, 200, "") }
func (f *fixture) create(path string, b object) object {
	f.t.Helper()
	return f.request("POST", path, b, 201, "")
}

func setup(t *testing.T) *fixture {
	var d *db.DB
	var e error
	if dsn := os.Getenv("LEDGER_TEST_POSTGRES_DSN"); dsn != "" {
		d, e = db.OpenWithOptions(db.Options{Driver: db.DriverPostgres, DSN: dsn})
		if e == nil {
			_, e = d.RW.Exec(db.TruncateAllPostgresSQL())
		}
	} else {
		d, e = db.Open(t.TempDir() + "/test.db")
	}
	if e != nil {
		t.Fatal(e)
	}
	t.Cleanup(func() { d.Close() })
	cfg := config.Load()
	cfg.Mode = "test"
	r, closeBooks := setupRouter(d, cfg)
	t.Cleanup(closeBooks)
	f := &fixture{t: t, r: r}
	b := object{"username": "Sky", "password": "abcdef"}
	f.token = Str(f.create("/auth/init", b)["token"])
	return f
}

func eq(t *testing.T, v, w any) {
	t.Helper()
	if JSON(v) != JSON(w) {
		t.Fatalf("got %s want %s", JSON(v), JSON(w))
	}
}

func rows(m object) []any { return m["items"].([]any) }
func TestInit(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	if !f.cookie.HttpOnly || f.cookie.SameSite != http.SameSiteLaxMode || f.cookie.Name != "ledger_session" {
		t.Fatal("cookie")
	}
	f.token = ""
	eq(t, f.get("/auth/profile")["username"], "Sky")
	eq(t, len(rows(f.get("/categories"))), 24)
	eq(t, rows(f.get("/categories"))[0].(object)["icon"], "utensils")
	eq(t, f.get("/auth/preferences"), Decode(`{"theme":"stone","color_mode":"system","accent":"emerald","brand_mode":"both","brand_title":"sky账本","brand_icon":"bento","nav_mode":"top","rail_collapsed":false,"hide_amounts":false,"bento_widgets":["budget","recent","spending","monthly_flow","net_worth","accounts"],"inventory_card_style":"ambient","inventory_bg_opacity":20,"pinned_tools":["ask","cards","bank"],"ai_enabled":true,"ai_auto_classify":false,"ai_auto_create_category":false,"ai_auto_create_rules":false}`))
	f.request("POST", "/auth/init", object{}, 409, "")
	f.cookie = nil
	f.request("GET", "/accounts", nil, 401, "")
}

func (f *fixture) account(typ string, n int64) {
	f.create("/accounts", object{"name": typ, "type": typ, "initial_balance_cents": n})
}

func tx(typ string, n int64, date string) object {
	return object{"type": typ, "amount_cents": n, "account_id": 1, "occurred_on": date, "remark": "备注"}
}

func TestLedger(t *testing.T) {
	allowParallel(t)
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
	eq(t, logs[0].(object)["balance_after_cents"], 200)
	eq(t, logs[1].(object)["balance_after_cents"], 301)
	eq(t, logs[0].(object)["remark"], "备注")
	eq(t, f.get("/net-worth")["net_assets_cents"], 99)
	b = tx("transfer", 151, "2026-05-03")
	b["to_account_id"] = 2
	f.request("PUT", "/transactions/1", b, 200, "")
	balances := func(x, y int) {
		a := rows(f.get("/accounts"))
		eq(t, a[0].(object)["balance_cents"], x)
		eq(t, a[1].(object)["balance_cents"], y)
	}
	balances(150, 151)
	f.request("DELETE", "/transactions/1", nil, 200, "")
	balances(301, 0)
	f.request("DELETE", "/accounts/1", nil, 409, "")
	b["to_account_id"] = 3
	b["amount_cents"] = 101
	f.create("/transactions", b)
	eq(t, rows(f.get("/accounts"))[2].(object)["balance_cents"], 0)
	f.request("POST", "/accounts/1/adjust", object{"target_balance_cents": 333, "occurred_on": "2026-05-04", "remark": "盘点"}, 200, "")
	eq(t, rows(f.get("/accounts/logs"))[0].(object)["balance_after_cents"], 333)
}

func TestInventory(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	for i, d := range []int{-1, 0, 7, 8} {
		r := f.create("/inventory/items", object{"name": "牛奶", "needs_restock": true, "initial_batch": object{"quantity": 1, "expires_on": time.Now().AddDate(0, 0, d).Format(time.DateOnly)}})
		eq(t, r["urgency_status"], []string{"expired", "expiring_soon", "expiring_soon", "future"}[i])
	}
	r := f.request("POST", "/inventory/items/1/restock", object{"quantity": 2}, 200, "")
	eq(t, r["needs_restock"], false)
	eq(t, r["total_quantity"], 3)
	eq(t, f.get("/widgets/bundle")["alerts"].(object)["expiring_soon_count"], 2)
}

func TestLocal(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	for _, s := range []string{"昨天午餐12.34元", "前天工资到账12.34", "5月3日转账12.34元"} {
		r := f.request("POST", "/ai/quick-entry", object{"text": s}, 200, "")
		eq(t, r["source"], "local")
		d := r["draft"].(object)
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
	allowParallel(t)
	f := setup(t)
	f.account("cash", 100)
	today := time.Now().Format(time.DateOnly)
	f.create("/transactions", tx("income", 10000, today))
	b := tx("expense", 3425, today)
	b["category_id"] = 1
	f.create("/transactions", b)
	f.request("PUT", "/budgets/monthly", object{"month": today[:7], "limit_cents": 4000}, 200, "")
	r := f.get("/widgets/bundle")
	eq(t, r["savings_rate_bps"], 6575)
	eq(t, r["month_balance_cents"], 6575)
	eq(t, r["today_expense_cents"], 3425)
	eq(t, r["budget"].(object)["status"], "near")
	eq(t, len(r["sparkline_7d"].([]any)), 7)
	eq(t, r["net_worth"].(object)["net_assets_cents"], 6675)
	f.create("/ai/providers", object{"name": "test", "model": "test", "api_key": "secret-test-value", "base_url": "https://example.invalid"})
	backup := f.get("/backup/export")
	if strings.Contains(JSON(backup), "secret-test-value") {
		t.Fatal("leak")
	}
	f.request("DELETE", "/transactions/2", nil, 200, "")
	f.request("POST", "/backup/restore", backup, 200, "")
	eq(t, f.get("/backup/export")["data"], backup["data"])
	eq(t, rows(f.get("/ai/providers"))[0].(object)["has_api_key"], true)
	backup["data"].(object)["accounts"].([]any)[0].(object)["balance_cents"] = 0
	f.request("POST", "/backup/restore", backup, 400, "")
	eq(t, f.get("/net-worth")["net_assets_cents"], 6675)
}

func TestPaidCreditEdit(t *testing.T) {
	allowParallel(t)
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
	f.request("POST", "/transactions/batch-delete", object{"ids": []int{1, 2}, "base_versions": transactionVersions(f)}, 200, "")
}

func TestPayments(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("bank", 1000)
	f.account("loan", 500)
	f.create("/liabilities/plans", object{"name": "分期", "account_id": 2, "total_cents": 500, "installment_cents": 250, "total_periods": 2, "next_due_date": "2026-01-31"})
	r := f.request("POST", "/liabilities/plans/1/pay", object{"amount_cents": 250, "from_account_id": 1, "occurred_on": "2026-01-30", "remark": "首期"}, 200, "")
	eq(t, r["next_due_date"], "2026-02-28")
	eq(t, f.get("/net-worth")["net_assets_cents"], 500)
	f.create("/liabilities/lendings", object{"direction": "lent", "counterparty": "A", "principal_cents": 123})
	f.request("POST", "/liabilities/lendings/1/repay", object{"amount_cents": 123, "account_id": 1, "occurred_on": "2026-02-02", "remark": "结清"}, 200, "")
	r = rows(f.get("/accounts/logs"))[0].(object)
	eq(t, r["occurred_on"], "2026-02-02")
	eq(t, r["remark"], "结清")
	eq(t, r["balance_after_cents"], 873)
}

type object = map[string]any

func JSON(v any) string { b, _ := json.Marshal(v); return string(b) }
func Decode(s string) object {
	var o object
	d := json.NewDecoder(strings.NewReader(s))
	d.UseNumber()
	_ = d.Decode(&o)
	return o
}

func Str(v any) string { s, _ := v.(string); return s }

func TestTrendAndPreviousPeriod(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("bank", 0)
	f.create("/transactions", tx("income", 500, "2024-02-29"))
	f.create("/transactions", tx("expense", 123, "2024-03-31"))
	f.create("/transactions", tx("income", 50, "2024-03-31"))
	f.create("/transactions", tx("income", 100, "2023-12-31"))
	m := f.get("/analytics/overview?period=month&value=2024-03")
	eq(t, m["prev_income_cents"], 500)
	eq(t, m["balance_cents"], -73)
	eq(t, f.get("/analytics/overview?period=year&value=2024")["prev_income_cents"], 100)
	r := rows(f.get("/analytics/trend?period=month&value=2024-03"))
	eq(t, len(r), 31)
	eq(t, r[0].(object)["balance_cents"], 0)
	eq(t, r[30], object{"label": "2024-03-31", "income_cents": 50, "expense_cents": 123, "balance_cents": -73, "tx_count": 2})
	y := rows(f.get("/analytics/trend?period=year&value=2024"))
	eq(t, len(y), 12)
	eq(t, y[1].(object)["income_cents"], 500)
	eq(t, len(rows(f.get("/analytics/trend?value=2024-02"))), 29)
	eq(t, f.get("/transactions?month=2024-03")["total"], 2)
}

func TestPreserveDueDayAndRecords(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("bank", 1000)
	path := "/liabilities/plans"
	f.create(path, object{"name": "分期", "total_cents": 400, "installment_cents": 100, "next_due_date": "2024-01-31"})
	payment := object{"amount_cents": 100, "from_account_id": 1, "occurred_on": "2024-01-31"}
	eq(t, f.request("POST", path+"/1/pay", payment, 200, "")["next_due_date"], "2024-02-29")
	eq(t, f.request("PUT", path+"/1", object{"next_due_date": "2024-02-29", "name": "更新"}, 200, "")["due_day"], 31)
	f.request("POST", path+"/1/pay", payment, 200, "")
	eq(t, rows(f.get(path))[0].(object)["next_due_date"], "2024-03-31")
	path = "/liabilities/lendings"
	for _, dir := range []string{"lent", "borrowed"} {
		f.create(path, object{"principal_cents": 300, "direction": dir, "counterparty": "A"})
	}
	f.request("POST", path+"/1/repay", object{"amount_cents": 100, "account_id": 1, "occurred_on": "2024-02-29"}, 200, "")
	r := rows(f.get(path))
	eq(t, r[0].(object)["records"], []any{})
	eq(t, len(r[1].(object)["records"].([]any)), 1)
	n := f.get("/net-worth")
	eq(t, n["total_assets_cents"], 1100)
	eq(t, n["total_liabilities_cents"], 300)
}

func TestInventoryGroupingAndSnooze(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	for _, d := range []int{7, 8} {
		f.create("/inventory/items", object{"name": "药", "needs_restock": true, "initial_batch": object{"quantity": d, "expires_on": time.Now().AddDate(0, 0, d).Format(time.DateOnly)}})
	}
	path := "/inventory/items/1"
	f.request("POST", path+"/snooze", object{"hours": 24}, 200, "")
	eq(t, f.get("/inventory")["counts"].(object)["expiring"], 0)
	eq(t, f.get("/widgets/bundle")["alerts"].(object)["expiring_soon_count"], 0)
	f.request("POST", path+"/restock", object{"quantity": 1}, 200, "")
	r := rows(f.get("/inventory"))
	a, b := r[0].(object), r[1].(object)
	eq(t, a["urgency_status"], "future")
	eq(t, len(a["batches"].([]any)), 1)
	eq(t, b["snoozed_until"], "")
	eq(t, b["needs_restock"], false)
	eq(t, b["total_quantity"], 8)
	eq(t, b["urgency_status"], "expiring_soon")
	eq(t, len(b["batches"].([]any)), 2)
	eq(t, b["batches"].([]any)[0].(object)["status"], "no_expiry")
}

func TestProtectionAndLibraries(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("cash", 0)
	tag := f.create("/tags", object{"name": "餐"})
	f.request("POST", "/tags", object{"name": "餐"}, 409, "")
	b := tx("expense", 25, "2026-01-01")
	b["tags"] = []string{"餐"}
	b["category_id"] = 1
	b["name"] = "午餐"
	b["frequency"] = "monthly"
	for k, v := range map[string]string{"templates": "apply", "recurring": "execute"} {
		path := "/" + k
		f.create(path, b)
		eq(t, rows(f.get(path))[0].(object)["name"], "午餐")
		f.request("POST", path+"/1/"+v, object{}, 200, "")
	}
	f.request("DELETE", "/tags/"+JSON(tag["id"]), nil, 409, "")
	f.request("DELETE", "/categories/1", nil, 409, "")
	f.request("POST", "/transactions/batch-delete", object{"ids": []int{1, 2}, "base_versions": transactionVersions(f)}, 200, "")
	f.request("DELETE", "/accounts/1", nil, 409, "")
	f.request("PUT", "/accounts/1", object{"type": "credit"}, 409, "")
}

func TestConcurrentReadersAndWriters(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("cash", 0)
	var wg sync.WaitGroup
	for i := range 12 {
		wg.Go(func() {
			for range 4 {
				method, path, body, want := "GET", "/auth/status", "", 200
				if i%3 == 0 {
					method, path, body, want = "POST", "/transactions", JSON(tx("income", 1, "2026-01-01")), 201
				} else if i%3 == 1 {
					path = "/widgets/bundle?month=2026-01"
				}
				req := httptest.NewRequest(method, "/api/v1"+path, strings.NewReader(body))
				req.Header.Set("Authorization", "Bearer "+f.token)
				w := httptest.NewRecorder()
				f.r.ServeHTTP(w, req)
				if w.Code != want {
					t.Errorf("%s: %d %s", path, w.Code, w.Body.String())
					return
				}
				if strings.HasPrefix(path, "/widgets") {
					r := Decode(w.Body.String())
					if r["month_income_cents"] != r["net_worth"].(object)["net_assets_cents"] {
						t.Error("inconsistent snapshot")
					}
				}
			}
		})
	}
	wg.Wait()
	eq(t, f.get("/net-worth")["net_assets_cents"], 16)
}

func TestRestoreValidationAndKeyIsolation(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("cash", 0)
	b := tx("expense", 25, "2026-01-01")
	b["category_id"] = 1
	f.create("/transactions", b)
	f.create("/ai/providers", object{"name": "demo", "model": "m", "base_url": "https://example.invalid", "api_key": "sk-secret-private"})
	saved := f.get("/backup/export")
	for table, changes := range map[string]object{"preferences": {"body": "{}"}, "transactions": {"category_id": 9, "occurred_on": "2026-02-29", "amount_cents": 25.5}} {
		for k, v := range changes {
			copy := Decode(JSON(saved))
			copy["data"].(object)[table].([]any)[0].(object)[k] = v
			f.request("POST", "/backup/restore", copy, 400, "")
			eq(t, f.get("/backup/export")["data"], saved["data"])
		}
	}
	saved["data"].(object)["providers"].([]any)[0].(object)["base_url"] = "https://other.invalid"
	f.request("POST", "/backup/restore", saved, 200, "")
	eq(t, rows(f.get("/ai/providers"))[0].(object)["has_api_key"], false)
}

func TestBudgetBoundaries(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("cash", 0)
	b := tx("expense", 85, "2024-02-29")
	b["category_id"] = 1
	f.create("/transactions", b)
	for limit, status := range map[int]string{0: "unset", 101: "normal", 100: "near", 85: "near", 84: "over"} {
		f.request("PUT", "/budgets/categories", object{"month": "2024-02", "category_id": 1, "limit_cents": limit}, 200, "")
		r := f.get("/budgets?month=2024-02")["categories"].([]any)
		eq(t, len(r), 1)
		eq(t, r[0].(object)["status"], status)
	}
}

func TestSeedDemoAndClearData(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	res := f.request("POST", "/backup/seed-demo", object{}, 200, "")
	eq(t, res["ok"], true)
	eq(t, res["months"], 12)
	txCount, err := res["transactions"].(json.Number).Int64()
	if err != nil || txCount < 300 {
		t.Fatalf("expected >=300 demo transactions, got %d (%v)", txCount, err)
	}
	for _, a := range rows(f.get("/accounts")) {
		m := a.(object)
		if m["type"] == "credit" || m["type"] == "loan" {
			continue
		}
		bal, err := m["balance_cents"].(json.Number).Int64()
		if err != nil || bal <= 0 {
			t.Fatalf("expected positive demo balance for %v, got %v (%v)", m["name"], m["balance_cents"], err)
		}
	}
	yearTrend := rows(f.get("/analytics/trend?period=year&value=" + time.Now().Format("2006")))
	eq(t, len(yearTrend), 12)
	backup := f.get("/backup/export")
	f.request("POST", "/backup/restore", backup, 200, "")
	f.request("POST", "/backup/clear-data", object{}, 200, "")
	eq(t, f.get("/net-worth")["net_assets_cents"], 0)
	eq(t, len(rows(f.get("/transactions"))), 0)
	eq(t, f.get("/auth/profile")["username"], "Sky")
}

func TestRestoreResetsSequencesAndAllowsNewWrites(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("cash", 500)
	b := tx("expense", 100, "2026-06-01")
	f.request("POST", "/transactions", b, 201, "req-key-1")
	f.create("/ai/providers", object{"name": "p1", "model": "m1", "base_url": "https://example.invalid/v1"})
	f.create("/notifications/channels", object{"type": "webhook", "name": "n1", "events": []string{"budget_alert"}, "schedule_hour": -1, "config": object{"webhook_url": "https://example.invalid/hook"}})
	snap := f.get("/backup/export")
	f.request("POST", "/backup/restore", snap, 200, "")
	f.create("/accounts", object{"name": "bank2", "type": "bank", "initial_balance_cents": 200})
	f.request("POST", "/transactions", tx("income", 50, "2026-06-02"), 201, "req-key-2")
	f.create("/ai/providers", object{"name": "p2", "model": "m2", "base_url": "https://example.invalid/v1"})
	f.create("/notifications/channels", object{"type": "webhook", "name": "n2", "events": []string{"daily_summary"}, "schedule_hour": -1, "config": object{"webhook_url": "https://example.invalid/hook2"}})
	eq(t, len(rows(f.get("/accounts"))), 2)
	eq(t, len(rows(f.get("/transactions"))), 2)
	eq(t, len(rows(f.get("/ai/providers"))), 2)
	eq(t, len(rows(f.get("/notifications/channels"))), 2)
}

func TestConcurrentAdjustEraseAndRepay(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("bank", 1000)
	f.account("cash", 1000)
	t1 := f.request("POST", "/transactions", object{"type": "transfer", "amount_cents": 100, "account_id": 1, "to_account_id": 2, "occurred_on": "2026-06-01"}, 201, "")
	var wg sync.WaitGroup
	delOK := make(chan int, 2)
	for range 2 {
		wg.Go(func() {
			req := httptest.NewRequest("DELETE", "/api/v1/transactions/"+JSON(t1["id"]), nil)
			req.Header.Set("Authorization", "Bearer "+f.token)
			w := httptest.NewRecorder()
			f.r.ServeHTTP(w, req)
			delOK <- w.Code
		})
	}
	wg.Wait()
	close(delOK)
	okCount := 0
	for code := range delOK {
		if code == 200 {
			okCount++
		}
	}
	if okCount != 1 {
		t.Fatalf("expected exactly one concurrent delete to succeed, got %d", okCount)
	}
	eq(t, rows(f.get("/accounts"))[0].(object)["balance_cents"], 1000)
	eq(t, rows(f.get("/accounts"))[1].(object)["balance_cents"], 1000)

	f.create("/liabilities/plans", object{"name": "plan", "account_id": 1, "total_cents": 100, "installment_cents": 100, "next_due_date": "2026-06-01"})
	payRes := make(chan int, 2)
	for range 2 {
		wg.Go(func() {
			req := httptest.NewRequest("POST", "/api/v1/liabilities/plans/1/pay", strings.NewReader(JSON(object{"amount_cents": 100, "from_account_id": 2, "occurred_on": "2026-06-01"})))
			req.Header.Set("Authorization", "Bearer "+f.token)
			w := httptest.NewRecorder()
			f.r.ServeHTTP(w, req)
			payRes <- w.Code
		})
	}
	wg.Wait()
	close(payRes)
	payOK := 0
	for code := range payRes {
		if code == 200 {
			payOK++
		}
	}
	if payOK != 1 {
		t.Fatalf("expected exactly one concurrent plan payment to succeed, got %d", payOK)
	}
	eq(t, rows(f.get("/accounts"))[1].(object)["balance_cents"], 900)

	f.create("/liabilities/lendings", object{"direction": "lent", "counterparty": "X", "principal_cents": 100})
	repayRes := make(chan int, 2)
	for range 2 {
		wg.Go(func() {
			req := httptest.NewRequest("POST", "/api/v1/liabilities/lendings/1/repay", strings.NewReader(JSON(object{"amount_cents": 100, "account_id": 1, "occurred_on": "2026-06-01"})))
			req.Header.Set("Authorization", "Bearer "+f.token)
			w := httptest.NewRecorder()
			f.r.ServeHTTP(w, req)
			repayRes <- w.Code
		})
	}
	wg.Wait()
	close(repayRes)
	repayOK := 0
	for code := range repayRes {
		if code == 200 {
			repayOK++
		}
	}
	if repayOK != 1 {
		t.Fatalf("expected exactly one concurrent lending repayment to succeed, got %d", repayOK)
	}
	eq(t, rows(f.get("/accounts"))[0].(object)["balance_cents"], 1100)
}
