package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestInboundWebhookQuickRecord(t *testing.T) {
	f := setup(t)
	f.account("cash", 0)
	f.account("bank", 50000)

	created := f.create("/webhooks/tokens", object{"name": "iPhone 快捷指令", "default_account_id": 2})
	plain := Str(created["token"])
	if !strings.HasPrefix(plain, "sky_wh_") {
		t.Fatalf("unexpected token prefix: %q", plain)
	}
	if strings.Contains(JSON(f.get("/webhooks/tokens")), plain) {
		t.Fatal("token list leaked plaintext token")
	}

	callWebhook := func(tok string, body object, idemp string, want int) (object, http.Header) {
		t.Helper()
		r := httptest.NewRequest("POST", "/api/v1/webhooks/quick-record", strings.NewReader(JSON(body)))
		if tok != "" {
			r.Header.Set("Authorization", "Bearer "+tok)
		}
		if idemp != "" {
			r.Header.Set("Idempotency-Key", idemp)
		}
		r.RemoteAddr = "10.0.0.9:12345"
		w := httptest.NewRecorder()
		f.r.ServeHTTP(w, r)
		if w.Code != want {
			t.Fatalf("webhook got %d want %d: %s", w.Code, want, w.Body.String())
		}
		return Decode(w.Body.String()), w.Header()
	}

	// Natural language local quick entry
	res, _ := callWebhook(plain, object{"text": "午饭麻辣烫28.5元"}, "wh-k1", 201)
	eq(t, res["source"], "local")
	tx1 := res["transaction"].(object)
	eq(t, tx1["amount_cents"], 2850)
	eq(t, tx1["account_id"], 2)

	// Idempotent replay does not double-charge
	resReplay, _ := callWebhook(plain, object{"text": "午饭麻辣烫28.5元"}, "wh-k1", 201)
	eq(t, resReplay["transaction"].(object)["id"], tx1["id"])

	// Structured direct entry by category_name and amount string
	resDirect, _ := callWebhook(plain, object{"type": "expense", "amount": "12.34", "category_name": "餐饮", "remark": "豆浆油条"}, "wh-k2", 201)
	eq(t, resDirect["source"], "direct")
	eq(t, resDirect["transaction"].(object)["amount_cents"], 1234)
	eq(t, resDirect["transaction"].(object)["category_name"], "餐饮")

	// Usage count tracks all 3 authenticated webhook calls (including the idempotent replay)
	toks := rows(f.get("/webhooks/tokens"))
	eq(t, toks[0].(object)["use_count"], 3)

	// Disable token -> 401
	tokID := JSON(toks[0].(object)["id"])
	f.request("PATCH", "/webhooks/tokens/"+tokID, object{"enabled": false}, 200, "")
	for range 5 {
		callWebhook(plain, object{"text": "奶茶18元"}, "", 401)
	}
	_, hdr := callWebhook(plain, object{"text": "奶茶18元"}, "", 429)
	if hdr.Get("Retry-After") == "" {
		t.Fatal("missing Retry-After header on 429")
	}
}

func TestRecurringAutoRunner(t *testing.T) {
	f := setup(t)
	f.account("bank", 100000)
	today := time.Now().Format(time.DateOnly)

	due := f.create("/recurring", object{
		"name":         "房租",
		"type":         "expense",
		"amount_cents": 30000,
		"account_id":   1,
		"category_id":  1,
		"occurred_on":  today,
		"next_run_on":  today,
		"anchor_day":   31,
		"frequency":    "monthly",
		"auto_enabled": true,
		"remark":       "月度房租",
	})
	paused := f.create("/recurring", object{
		"name":         "视频会员",
		"type":         "expense",
		"amount_cents": 2500,
		"account_id":   1,
		"occurred_on":  today,
		"next_run_on":  today,
		"frequency":    "monthly",
		"auto_enabled": false,
	})
	_ = due
	_ = paused

	run := f.request("POST", "/recurring/run-due", object{}, 200, "")
	eq(t, run["executed"], 1)
	// Running again same day does not duplicate
	run2 := f.request("POST", "/recurring/run-due", object{}, 200, "")
	eq(t, run2["executed"], 0)
	eq(t, f.get("/transactions")["total"], 1)
	eq(t, rows(f.get("/accounts"))[0].(object)["balance_cents"], 70000)
	list := rows(f.get("/recurring"))
	if Str(list[0].(object)["next_run_on"]) <= today {
		t.Fatalf("expected next_run_on advanced past %s, got %v", today, list[0].(object)["next_run_on"])
	}
}

func TestThirdPartyBillCSVImport(t *testing.T) {
	f := setup(t)
	f.account("wallet", 100000)

	wxCSV := strings.Join([]string{
		"微信支付账单明细",
		"导出时间: 2026-12-20",
		"交易时间,交易类型,交易对方,商品,收/支,金额(元),支付方式,当前状态,交易单号,商户单号,备注",
		"2026-12-18 12:30:00,商户消费,瑞幸咖啡,生椰拿铁,支出,¥18.50,零钱,支付成功,WX20261218001,M1,/",
		"2026-12-18 13:00:00,商户消费,某某商店,测试关闭,支出,¥99.00,零钱,已全额退款,WX20261218002,M2,/",
		"2026-12-18 15:00:00,零钱提现,招商银行,/,/,¥100.00,零钱,已到账,WX20261218003,M3,/",
	}, "\n")

	res1 := f.request("POST", "/transactions/import/csv", object{"csv_content": wxCSV, "default_account_id": 1}, 200, "")
	eq(t, res1["source"], "wechat")
	eq(t, res1["imported"], 1)
	eq(t, res1["skipped"], 2)

	// Second import deduplicates by order ID
	res2 := f.request("POST", "/transactions/import/csv", object{"csv_content": wxCSV, "default_account_id": 1}, 200, "")
	eq(t, res2["imported"], 0)
	eq(t, res2["duplicated"], 1)

	aliCSV := strings.Join([]string{
		"支付宝交易记录明细",
		"----------------------",
		"交易时间,交易分类,交易对方,对方账号,商品说明,收/支,金额,收/付款方式,交易状态,交易订单号,商家订单号,备注",
		"2026-12-19 19:20:00,餐饮美食,海底捞,hl@ex,晚餐,支出,238.40,余额宝,交易成功,ALI20261219001,S1,",
		"2026-12-19 20:00:00,投资理财,余额宝,yeb,收益发放,收入,1.25,余额宝,交易成功,ALI20261219002,S2,",
		"2026-12-19 21:00:00,购物,某店,s,未付款订单,支出,500.00,花呗,交易关闭,ALI20261219003,S3,",
	}, "\n")

	aliRes := f.request("POST", "/transactions/import/csv", object{"csv_content": aliCSV, "default_account_id": 1}, 200, "")
	eq(t, aliRes["source"], "alipay")
	eq(t, aliRes["imported"], 2)
	eq(t, aliRes["skipped"], 1)

	// Balance: 100000 - 1850 - 23840 + 125 = 74435
	eq(t, rows(f.get("/accounts"))[0].(object)["balance_cents"], 74435)
}

func TestSecurityAndProtocolFixes(t *testing.T) {
	f := setup(t)
	// 1. gzip;q=0 must not compress response
	req := httptest.NewRequest("GET", "/api/v1/health", nil)
	req.Header.Set("Accept-Encoding", "gzip;q=0")
	w := httptest.NewRecorder()
	f.r.ServeHTTP(w, req)
	if w.Header().Get("Content-Encoding") == "gzip" {
		t.Fatal("gzip;q=0 should not return Content-Encoding: gzip")
	}

	// 2. X-Forwarded-Proto: https marks session cookie Secure
	reqLogin := httptest.NewRequest("POST", "/api/v1/auth/login", strings.NewReader(`{"username":"Sky","password":"abcdef"}`))
	reqLogin.Header.Set("X-Forwarded-Proto", "https")
	reqLogin.RemoteAddr = "10.0.0.2:9000"
	wLogin := httptest.NewRecorder()
	f.r.ServeHTTP(wLogin, reqLogin)
	if wLogin.Code != 200 {
		t.Fatalf("login failed: %d %s", wLogin.Code, wLogin.Body.String())
	}
	cookies := wLogin.Result().Cookies()
	if len(cookies) == 0 || !cookies[0].Secure {
		t.Fatalf("expected Secure cookie under X-Forwarded-Proto: https, got %+v", cookies)
	}

	// 3. Password change returns new Bearer token while old token stops working
	oldToken := f.token
	pwRes := f.request("POST", "/auth/password", object{"current_password": "abcdef", "new_password": "newpassword1"}, 200, "")
	newToken := Str(pwRes["token"])
	if newToken == "" || newToken == oldToken {
		t.Fatal("expected new token on password change")
	}
	f.token = oldToken
	f.cookie = nil
	f.request("GET", "/auth/profile", nil, 401, "")
	f.token = newToken
	eq(t, f.get("/auth/profile")["username"], "Sky")

	// 4. Login brute-force limiter returns 429 after 5 failed attempts
	badLogin := func() *httptest.ResponseRecorder {
		r := httptest.NewRequest("POST", "/api/v1/auth/login", strings.NewReader(`{"username":"Sky","password":"wrong"}`))
		r.RemoteAddr = "203.0.113.55:4000"
		rec := httptest.NewRecorder()
		f.r.ServeHTTP(rec, r)
		return rec
	}
	for i := range 5 {
		if rec := badLogin(); rec.Code != 401 {
			t.Fatalf("attempt %d: got %d want 401", i+1, rec.Code)
		}
	}
	blocked := badLogin()
	if blocked.Code != 429 || blocked.Header().Get("Retry-After") == "" {
		t.Fatalf("expected 429 with Retry-After, got %d %v", blocked.Code, blocked.Header())
	}
	var payload map[string]any
	_ = json.Unmarshal(blocked.Body.Bytes(), &payload)
	if payload["error"] == nil {
		t.Fatalf("expected error envelope, got %s", blocked.Body.String())
	}
}
