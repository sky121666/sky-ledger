package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestInboundWebhookQuickRecord(t *testing.T) {
	allowParallel(t)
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
	queryToken := httptest.NewRequest("POST", "/api/v1/webhooks/quick-record?token="+plain, strings.NewReader(`{"amount_cents":1}`))
	queryToken.RemoteAddr = "10.0.0.8:12345"
	queryTokenW := httptest.NewRecorder()
	f.r.ServeHTTP(queryTokenW, queryToken)
	if queryTokenW.Code != 401 {
		t.Fatalf("query token authentication must be rejected, got %d", queryTokenW.Code)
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

	// Usage count excludes idempotent duplicate replays.
	toks := rows(f.get("/webhooks/tokens"))
	eq(t, toks[0].(object)["use_count"], 2)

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

func TestInboundWebhookSuccessRateLimit(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("cash", 0)
	created := f.create("/webhooks/tokens", object{"name": "限流测试"})
	plain := Str(created["token"])
	body := JSON(object{"amount_cents": 1})
	for i := 0; i < 60; i++ {
		req := httptest.NewRequest("POST", "/api/v1/webhooks/quick-record", strings.NewReader(body))
		req.Header.Set("Authorization", "Bearer "+plain)
		req.Header.Set("Idempotency-Key", "success-rate-limit")
		req.RemoteAddr = "10.0.0.20:12345"
		w := httptest.NewRecorder()
		f.r.ServeHTTP(w, req)
		if w.Code != 201 {
			t.Fatalf("request %d got %d want 201: %s", i+1, w.Code, w.Body.String())
		}
	}
	req := httptest.NewRequest("POST", "/api/v1/webhooks/quick-record", strings.NewReader(body))
	req.Header.Set("Authorization", "Bearer "+plain)
	req.RemoteAddr = "10.0.0.20:12345"
	w := httptest.NewRecorder()
	f.r.ServeHTTP(w, req)
	if w.Code != 429 || w.Header().Get("Retry-After") == "" {
		t.Fatalf("expected successful webhook rate limit, got %d %v", w.Code, w.Header())
	}
}

func TestRecurringAutoRunner(t *testing.T) {
	allowParallel(t)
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
	allowParallel(t)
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

func TestCrossPlatformBillDedup(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.create("/accounts", object{"name": "招商银行", "type": "bank", "initial_balance_cents": 100000, "note": "尾号1234"})
	wxCSV := strings.Join([]string{
		"微信支付账单明细",
		"交易时间,交易类型,交易对方,商品,收/支,金额(元),支付方式,当前状态,交易单号,商户订单号,备注",
		"2026-12-22 12:30:00,商户消费,瑞幸咖啡,生椰拿铁,支出,¥18.50,招商银行储蓄卡(1234),支付成功,WX_CROSS_1,M1,/",
	}, "\n")
	aliCSV := strings.Join([]string{
		"支付宝交易记录明细",
		"交易时间,交易分类,交易对方,对方账号,商品说明,收/支,金额,收/付款方式,交易状态,交易订单号,商家订单号,备注",
		"2026-12-22 12:31:00,餐饮美食,瑞幸咖啡,lk@ex,生椰拿铁,支出,18.50,招商银行储蓄卡(1234),交易成功,ALI_CROSS_1,A1,",
	}, "\n")

	wx := f.request("POST", "/transactions/import/csv", object{"csv_content": wxCSV, "default_account_id": 1}, 200, "")
	eq(t, wx["imported"], 1)
	preview := f.request("POST", "/transactions/import/csv", object{"csv_content": aliCSV, "default_account_id": 1, "dry_run": true}, 200, "")
	eq(t, preview["ready_count"], 0)
	eq(t, preview["duplicated"], 1)
	conflicts := preview["conflicts"].([]any)
	if len(conflicts) != 1 || !strings.Contains(Str(conflicts[0].(object)["reason"]), "跨平台账单") {
		t.Fatalf("expected cross-platform conflict, got %v", preview["conflicts"])
	}

	forced := f.request("POST", "/transactions/import/csv", object{
		"csv_content": aliCSV, "default_account_id": 1, "force_row_keys": []string{"ALI_CROSS_1"},
	}, 200, "")
	eq(t, forced["imported"], 1)
	eq(t, f.get("/transactions")["total"], 2)
}

func TestSyncOperationReplayAndExternalSourceNamespace(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	accID := f.create("/accounts", object{"name": "主账户", "type": "bank", "initial_balance_cents": 100000})["id"]
	created := f.create("/transactions", object{
		"type": "expense", "amount_cents": 1000, "account_id": accID,
		"occurred_on": "2026-12-20", "remark": "午餐", "client_key": "sync-replay-base",
	})

	update := object{
		"operations": []object{{
			"op_id": "op-replay-update", "action": "update", "transaction_id": created["id"],
			"base_updated_at": created["updated_at"], "payload": object{
				"type": "expense", "amount_cents": 1500, "account_id": accID,
				"occurred_on": "2026-12-20", "remark": "午餐（改）",
			},
		}},
	}
	first := f.request("POST", "/transactions/sync", update, 200, "")
	firstResult := first["results"].([]any)[0].(object)
	eq(t, firstResult["status"], "applied")
	firstTx := firstResult["transaction"].(object)
	second := f.request("POST", "/transactions/sync", update, 200, "")
	secondResult := second["results"].([]any)[0].(object)
	eq(t, secondResult["status"], "applied")
	eq(t, secondResult["transaction"].(object)["updated_at"], firstTx["updated_at"])
	eq(t, rows(f.get("/accounts"))[0].(object)["balance_cents"], 98500)

	changedPayload := object{
		"operations": []object{{
			"op_id": "op-replay-update", "action": "update", "transaction_id": created["id"],
			"payload": object{"type": "expense", "amount_cents": 1600, "account_id": accID, "occurred_on": "2026-12-20", "remark": "不应覆盖"},
		}},
	}
	changed := f.request("POST", "/transactions/sync", changedPayload, 200, "")
	eq(t, changed["results"].([]any)[0].(object)["status"], "conflict")
	eq(t, f.get("/transactions")["items"].([]any)[0].(object)["amount_cents"], 1500)

	conflictReplay := object{"operations": []object{{
		"op_id": "op-replay-conflict", "action": "update", "transaction_id": created["id"],
		"base_updated_at": created["updated_at"], "payload": object{
			"type": "expense", "amount_cents": 1800, "account_id": accID,
			"occurred_on": "2026-12-20", "remark": "过期冲突",
		},
	}}}
	conflictFirst := f.request("POST", "/transactions/sync", conflictReplay, 200, "")
	conflictFirstResult := conflictFirst["results"].([]any)[0].(object)
	eq(t, conflictFirstResult["status"], "conflict")
	eq(t, conflictFirstResult["server_transaction"].(object)["amount_cents"], 1500)
	f.request("PUT", fmt.Sprintf("/transactions/%v", created["id"]), object{
		"type": "expense", "amount_cents": 1700, "account_id": accID,
		"occurred_on": "2026-12-20", "remark": "服务器后续修改",
		"base_updated_at": firstTx["updated_at"],
	}, 200, "")
	conflictAgain := f.request("POST", "/transactions/sync", conflictReplay, 200, "")
	eq(t, conflictAgain["results"].([]any)[0].(object)["status"], "conflict")
	eq(t, conflictAgain["results"].([]any)[0].(object)["server_transaction"].(object)["amount_cents"], 1500)

	invalidSync := object{"operations": []object{{"op_id": "op-replay-error", "action": "unknown"}}}
	invalidFirst := f.request("POST", "/transactions/sync", invalidSync, 200, "")
	eq(t, invalidFirst["results"].([]any)[0].(object)["status"], "error")
	invalidAgain := f.request("POST", "/transactions/sync", invalidSync, 200, "")
	eq(t, invalidAgain["results"].([]any)[0].(object)["status"], "error")
	eq(t, invalidAgain["results"].([]any)[0].(object)["message"], invalidFirst["results"].([]any)[0].(object)["message"])

	delete := object{"operations": []object{{"op_id": "op-replay-delete", "action": "delete", "transaction_id": created["id"]}}}
	deleted := f.request("POST", "/transactions/sync", delete, 200, "")
	eq(t, deleted["results"].([]any)[0].(object)["status"], "applied")
	deletedAgain := f.request("POST", "/transactions/sync", delete, 200, "")
	eq(t, deletedAgain["results"].([]any)[0].(object)["status"], "applied")

	wx := f.create("/transactions", object{
		"type": "expense", "amount_cents": 2800, "account_id": accID,
		"occurred_on": "2026-12-20", "remark": "微信订单", "external_source": "wechat", "external_ref": "ORDER-1", "force_duplicate": true,
	})
	ali := f.create("/transactions", object{
		"type": "expense", "amount_cents": 2800, "account_id": accID,
		"occurred_on": "2026-12-20", "remark": "支付宝订单", "external_source": "alipay", "external_ref": "ORDER-1", "force_duplicate": true,
	})
	if wx["id"] == ali["id"] {
		t.Fatalf("different external sources should not deduplicate: wx=%v ali=%v", wx["id"], ali["id"])
	}
	same := f.create("/transactions", object{
		"type": "expense", "amount_cents": 2800, "account_id": accID,
		"occurred_on": "2026-12-20", "remark": "微信订单重试", "external_source": "wechat", "external_ref": "ORDER-1", "force_duplicate": true,
	})
	eq(t, same["id"], wx["id"])
	conflict := f.request("POST", "/transactions", object{
		"type": "income", "amount_cents": 2800, "account_id": accID,
		"occurred_on": "2026-12-20", "remark": "错误复用单号", "external_source": "wechat", "external_ref": "ORDER-1", "force_duplicate": true,
	}, 409, "")
	if conflict["error"] == nil {
		t.Fatal("expected explicit conflict for same source external_ref with different transaction")
	}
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

	// 2. X-Forwarded-Proto: https from a trusted proxy marks session cookie Secure
	reqLogin := httptest.NewRequest("POST", "/api/v1/auth/login", strings.NewReader(`{"username":"Sky","password":"abcdef"}`))
	reqLogin.Header.Set("X-Forwarded-Proto", "https")
	reqLogin.RemoteAddr = "127.0.0.1:9000"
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

func TestBillAccountRoutingAndManualDedup(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.create("/accounts", object{"name": "微信", "type": "wallet", "initial_balance_cents": 10000})                   // id=1
	f.create("/accounts", object{"name": "支付宝", "type": "wallet", "initial_balance_cents": 10000})                  // id=2
	f.create("/accounts", object{"name": "招行理财", "type": "bank", "initial_balance_cents": 500000})                  // id=3
	f.create("/accounts", object{"name": "招行信用卡", "type": "credit", "initial_balance_cents": 0, "note": "尾号8888"})  // id=4
	f.create("/accounts", object{"name": "银行卡", "type": "bank", "initial_balance_cents": 200000, "note": "尾号1234"}) // id=5
	f.create("/accounts", object{"name": "余额宝", "type": "wallet", "initial_balance_cents": 10000})                  // id=6

	// User manually recorded 1 coffee of ¥18.50 on 2026-12-18 before importing monthly bills.
	manual := tx("expense", 1850, "2026-12-18")
	manual["account_id"] = 1
	manual["remark"] = "早上手动记的咖啡"
	f.create("/transactions", manual)

	wxCSV := strings.Join([]string{
		"微信支付账单明细",
		"交易时间,交易类型,交易对方,商品,收/支,金额(元),支付方式,当前状态,交易单号,商户单号,备注",
		"2026-12-18 09:00:00,商户消费,瑞幸咖啡,早咖啡,支出,¥18.50,零钱,支付成功,WX_DUP_1,M1,/",
		"2026-12-18 14:00:00,商户消费,瑞幸咖啡,下午咖啡,支出,¥18.50,零钱,支付成功,WX_DUP_2,M2,/",
		"2026-12-18 19:00:00,商户消费,海底捞,聚餐,支出,¥300.00,招商银行信用卡(8888),支付成功,WX_CC_1,M3,/",
		"2026-12-18 20:00:00,商户消费,山姆会员店,采购,支出,¥500.00,招商银行储蓄卡(1234),支付成功,WX_BK_1,M4,/",
	}, "\n")

	resWx := f.request("POST", "/transactions/import/csv", object{
		"csv_content":        wxCSV,
		"default_account_id": 1,
	}, 200, "")
	eq(t, resWx["source"], "wechat")
	eq(t, resWx["imported"], 3) // 1 manual deduped, 2nd coffee + cc + debit imported
	eq(t, resWx["duplicated"], 1)
	eq(t, resWx["matched_accounts"], 4) // all 4 rows resolved accounts before dedup check

	// Alipay bill on same day has its own ¥18.50 coffee via 余额宝&红包 (must NOT be swallowed since slot was consumed!)
	aliCSV := strings.Join([]string{
		"支付宝交易记录明细",
		"交易时间,交易分类,交易对方,对方账号,商品说明,收/支,金额,收/付款方式,交易状态,交易订单号,商家订单号,备注",
		"2026-12-18 16:00:00,饮品,星巴克,sb@ex,美式,支出,18.50,余额宝&红包,交易成功,ALI_COF_1,S1,",
	}, "\n")
	resAli := f.request("POST", "/transactions/import/csv", object{
		"csv_content":        aliCSV,
		"default_account_id": 1,
	}, 200, "")
	eq(t, resAli["source"], "alipay")
	eq(t, resAli["imported"], 1)
	eq(t, resAli["duplicated"], 0)
	eq(t, resAli["matched_accounts"], 1)

	accs := rows(f.get("/accounts"))
	balByName := map[string]any{}
	for _, raw := range accs {
		a := raw.(object)
		balByName[Str(a["name"])] = a["balance_cents"]
	}
	// 微信: 10000 - 1850 (manual) - 1850 (2nd wx coffee) = 6300
	eq(t, balByName["微信"], 6300)
	// 支付宝: untouched! (strictly isolated from 余额宝)
	eq(t, balByName["支付宝"], 10000)
	// 余额宝: 10000 - 1850 = 8150 (matched from 余额宝&红包)
	eq(t, balByName["余额宝"], 8150)
	// 招行理财: untouched!
	eq(t, balByName["招行理财"], 500000)
	// 招行信用卡: debt increases positively to 30000
	eq(t, balByName["招行信用卡"], 30000)
	// 银行卡: 200000 - 50000 = 150000
	eq(t, balByName["银行卡"], 150000)
}

func TestBillDryRunPreviewAndForceOverride(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.create("/accounts", object{"name": "微信", "type": "wallet", "initial_balance_cents": 10000})                  // id=1
	f.create("/accounts", object{"name": "招行信用卡", "type": "credit", "initial_balance_cents": 0, "note": "尾号8888"}) // id=2

	manual := tx("expense", 1850, "2026-12-18")
	manual["account_id"] = 1
	manual["category_id"] = 1
	manual["remark"] = "瑞幸咖啡"
	f.create("/transactions", manual)

	wxCSV := strings.Join([]string{
		"微信支付账单明细",
		"交易时间,交易类型,交易对方,商品,收/支,金额(元),支付方式,当前状态,交易单号,商户单号,备注",
		"2026-12-18 09:00:00,商户消费,瑞幸咖啡,早咖啡,支出,¥18.50,零钱,支付成功,WX_PREVIEW_1,M1,/",
		"2026-12-18 19:00:00,商户消费,海底捞,聚餐,支出,¥200.00,招商银行信用卡(8888),支付成功,WX_PREVIEW_2,M2,/",
	}, "\n")

	// 1. Dry-run preview produces breakdown & conflict score without writing any rows.
	prev := f.request("POST", "/transactions/import/csv", object{
		"csv_content":        wxCSV,
		"default_account_id": 1,
		"dry_run":            true,
	}, 200, "")
	eq(t, prev["dry_run"], true)
	eq(t, prev["ready_count"], 1)
	eq(t, prev["imported"], 0)
	eq(t, prev["duplicated"], 1)
	eq(t, f.get("/transactions")["total"], 1) // unchanged!

	conflicts := prev["conflicts"].([]any)
	eq(t, len(conflicts), 1)
	c0 := conflicts[0].(object)
	eq(t, c0["row_key"], "WX_PREVIEW_1")
	if !strings.Contains(Str(c0["reason"]), "同账户") || !strings.Contains(Str(c0["reason"]), "商户/备注吻合") {
		t.Fatalf("unexpected conflict reason: %v", c0)
	}
	breakdown := prev["account_breakdown"].([]any)
	eq(t, len(breakdown), 1)
	eq(t, breakdown[0].(object)["account_name"], "招行信用卡")

	// 2. User unchecks skip (forces WX_PREVIEW_1 to import) -> both rows land cleanly.
	imp := f.request("POST", "/transactions/import/csv", object{
		"csv_content":        wxCSV,
		"default_account_id": 1,
		"force_row_keys":     []string{"WX_PREVIEW_1"},
	}, 200, "")
	eq(t, imp["imported"], 2)
	eq(t, imp["duplicated"], 0)
	eq(t, f.get("/transactions")["total"], 3)
	eq(t, rows(f.get("/accounts"))[1].(object)["balance_cents"], 20000)

	// 3. Dry-run on standard sky-ledger.csv also performs zero writes.
	skyCSV := "occurred_on,type,amount_cents,account_id,remark\n2026-12-20,expense,500,1,测试预检"
	skyPrev := f.request("POST", "/transactions/import/csv", object{
		"csv_content":        skyCSV,
		"default_account_id": 1,
		"dry_run":            true,
	}, 200, "")
	eq(t, skyPrev["source"], "sky")
	eq(t, skyPrev["ready_count"], 1)
	eq(t, f.get("/transactions")["total"], 3) // unchanged!

	// 4. An accepted category suggestion is applied after duplicate matching.
	unknownCSV := strings.Join([]string{
		"微信支付账单明细",
		"交易时间,交易类型,交易对方,商品,收/支,金额(元),支付方式,当前状态,交易单号,商户单号,备注",
		"2026-12-21 12:00:00,商户消费,神秘商户,午餐,支出,12.00,零钱,支付成功,WX_CATEGORY_1,M4,/",
	}, "\n")
	f.request("POST", "/transactions/import/csv", object{
		"csv_content": unknownCSV, "default_account_id": 1,
		"category_overrides": object{"WX_CATEGORY_1": 1},
	}, 200, "")
	items := rows(f.get("/transactions"))
	eq(t, items[0].(object)["category_id"], 1)
}

func TestForcedDuplicateDoesNotConsumeManualSlot(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("cash", 100000)
	manual := tx("expense", 1850, "2026-12-18")
	manual["remark"] = "手动咖啡"
	f.create("/transactions", manual)
	csv := strings.Join([]string{
		"微信支付账单明细",
		"交易时间,交易类型,交易对方,商品,收/支,金额(元),支付方式,当前状态,交易单号,商户单号,备注",
		"2026-12-18 09:00:00,商户消费,咖啡店,早咖啡,支出,18.50,零钱,支付成功,WX_FORCE,M1,/",
		"2026-12-18 14:00:00,商户消费,咖啡店,下午咖啡,支出,18.50,零钱,支付成功,WX_SKIP,M2,/",
	}, "\n")
	res := f.request("POST", "/transactions/import/csv", object{
		"csv_content": csv, "default_account_id": 1, "force_row_keys": []string{"WX_FORCE"},
	}, 200, "")
	eq(t, res["imported"], 1)
	eq(t, res["duplicated"], 1)
}
