package main

import (
	"database/sql"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

const quickRecordPath = "/webhooks/quick-record"

// Keep the model call in flight until the test explicitly releases it.
type webhookProvider struct {
	calls   atomic.Int32
	entered chan struct{}
	release func()
}

func holdWebhookProvider(t *testing.T, f *fixture) *webhookProvider {
	t.Helper()
	resume := make(chan struct{})
	p := &webhookProvider{entered: make(chan struct{}), release: sync.OnceFunc(func() { close(resume) })}
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if p.calls.Add(1) == 1 {
			close(p.entered)
		}
		select {
		case <-resume:
		case <-time.After(4 * time.Second):
			http.Error(w, "timeout", 503)
			return
		}
		content := JSON(object{"type": "expense", "amount_cents": 2850, "remark": "午餐", "occurred_on": "2026-01-03"})
		_, _ = io.WriteString(w, JSON(object{"choices": []object{{"message": object{"content": content}}}}))
	}))
	t.Cleanup(s.Close)
	t.Cleanup(p.release)
	f.create("/ai/providers", object{"name": "test", "model": "test", "base_url": s.URL, "allow_private_ip": true, "allow_data_upload": true, "is_default": true})
	return p
}

func asyncWebhookRequest(f *fixture, method, path string, body object, key string) <-chan *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, "/api/v1"+path, strings.NewReader(JSON(body)))
	r.Header.Set("Authorization", "Bearer "+f.token)
	r.Header.Set("Idempotency-Key", key)
	done := make(chan *httptest.ResponseRecorder, 1)
	go func() {
		w := httptest.NewRecorder()
		f.r.ServeHTTP(w, r)
		done <- w
	}()
	return done
}

func waitForProvider(t *testing.T, p *webhookProvider) {
	t.Helper()
	select {
	case <-p.entered:
	case <-time.After(3 * time.Second):
		t.Fatal("AI provider was not called")
	}
}

func webhookFixture(t *testing.T, f *fixture) *fixture {
	t.Helper()
	wh := f.create("/webhooks/tokens", object{"name": "快捷记账", "default_account_id": 1})
	return &fixture{t: t, r: f.r, token: Str(wh["token"])}
}

func TestWebhookPreflightWriterAndReplay(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("cash", 100000)
	hook := webhookFixture(t, f)
	p := holdWebhookProvider(t, f)
	body := object{"text": "午饭麻辣烫28.5元", "occurred_on": "2026-01-03"}
	first := asyncWebhookRequest(hook, "POST", quickRecordPath, body, "same-key")
	waitForProvider(t, p)
	second := asyncWebhookRequest(hook, "POST", quickRecordPath, body, "same-key")
	start := time.Now()
	normal := asyncWebhookRequest(f, "POST", "/transactions", tx("expense", 110, "2026-01-03"), "other-key")
	var w *httptest.ResponseRecorder
	select {
	case w = <-normal:
		t.Logf("normal transaction finished in %v while AI was blocked", time.Since(start))
	case <-time.After(350 * time.Millisecond):
		t.Error("normal transaction still waiting after 350ms")
	}
	if delay := 350*time.Millisecond - time.Since(start); delay > 0 {
		time.Sleep(delay)
	}
	p.release()
	if w == nil {
		w = <-normal
	}
	one, two := <-first, <-second
	eq(t, w.Code, 201)
	eq(t, one.Code, 201)
	eq(t, two.Code, 201)
	result := Decode(one.Body.String())
	eq(t, result["source"], "ai")
	eq(t, Decode(two.Body.String())["transaction"], result["transaction"])
	third := hook.request("POST", quickRecordPath, body, 201, "same-key")
	eq(t, third["transaction"], result["transaction"])
	eq(t, p.calls.Load(), 1)
	eq(t, third["source"], "local")
	eq(t, rows(f.get("/webhooks/tokens"))[0].(object)["use_count"], 1)
	checkFlowBalance(f, 97040, 2)
}

func TestWebhookPreflightKnownOrders(t *testing.T) {
	allowParallel(t)
	f, merged, _ := mergedWechatOrder(t)
	hook := webhookFixture(t, f)
	p := holdWebhookProvider(t, f)
	p.release()
	order := object{"external_source": " WeChat ", "external_ref": " WX2 ", "text": "午饭18.5元", "occurred_on": "2026-12-18"}
	eq(t, hook.create(quickRecordPath, order)["transaction"], merged)
	f.account("cash", 10000)
	order["account_id"] = 2
	hook.request("POST", quickRecordPath, order, 409, "")
	order["amount_cents"], order["account_id"] = 1851, 1
	hook.request("POST", quickRecordPath, order, 409, "")
	direct := object{"amount_cents": 2850, "client_key": "body-key", "occurred_on": "2026-01-03"}
	created := hook.request("POST", quickRecordPath, direct, 201, "different-header")
	for _, key := range []string{"body-key", "different-header"} {
		eq(t, hook.request("POST", quickRecordPath, object{"text": "午餐28.50元"}, 201, key)["transaction"], created["transaction"])
	}
	eq(t, hook.create(quickRecordPath, object{"text": "午餐28.50元", "client_key": "body-key"})["transaction"], created["transaction"])
	hook.request("POST", quickRecordPath, object{"amount_cents": 2851, "occurred_on": "2026-01-03"}, 409, "different-header")
	hook.request("POST", quickRecordPath, object{"text": "午餐28.50元", "client_key": strings.Repeat("x", 129)}, 400, "")
	eq(t, p.calls.Load(), 0)
	eq(t, rows(f.get("/webhooks/tokens"))[0].(object)["use_count"], 1)
	checkFlowBalance(f, 5300, 4)
}

func TestWebhookPreflightAccountName(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("cash", 100000)
	f.account("bank", 100000)
	f.account("credit", 0)
	f.request("PUT", "/accounts/3", object{"is_archived": true}, 200, "")
	hook := webhookFixture(t, f)
	p := holdWebhookProvider(t, f)
	p.release()
	for _, in := range []object{
		{"amount_cents": 321, "account_name": "根本不存在的账户"},
		{"amount_cents": 321, "account_name": "bank", "account_id": 1},
		{"amount_cents": 321, "account_id": 0},
		{"amount_cents": 321, "account_id": -1},
		{"text": "早餐12元", "account_id": 3},
		{"amount_cents": 321, "account_id": 999},
		{"text": "早餐12元", "account_name": "credit"},
		{"text": "早餐12元", "account_name": "不存在", "account_id": 2},
	} {
		res := hook.request("POST", quickRecordPath, in, 400, "")
		if !strings.Contains(Str(res["error"].(object)["message"]), "账户") {
			t.Fatal(res)
		}
	}
	eq(t, p.calls.Load(), 0)
	eq(t, f.get("/accounts/logs")["total"], 0)
	eq(t, f.get("/transactions")["total"], 0)
	eq(t, rows(f.get("/webhooks/tokens"))[0].(object)["use_count"], 0)
	f.account("cash", 100000)
	hook.request("POST", quickRecordPath, object{"amount_cents": 321, "account_name": "cash"}, 400, "")
	named := hook.create(quickRecordPath, object{"amount_cents": 321, "account_id": 4, "account_name": "cash"})
	eq(t, named["transaction"].(object)["account_id"], 4)
}

func TestWebhookPreflightTransferAccount(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("cash", 10000)
	f.account("bank", 0)
	f.request("PUT", "/accounts/2", object{"is_archived": true}, 200, "")
	hook := webhookFixture(t, f)
	p := holdWebhookProvider(t, f)
	p.release()
	b := tx("transfer", 321, "2026-01-03")
	for _, id := range []int{2, 0, -1, 999} {
		b["to_account_id"] = id
		hook.request("POST", quickRecordPath, b, 400, "transfer-key")
	}
	hook.request("POST", quickRecordPath, object{"text": "早餐12元", "to_account_id": 2}, 400, "")
	eq(t, p.calls.Load(), 0)
	checkNoWebhookTransfer(t, f)
	f.request("PUT", "/accounts/2", object{"is_archived": false}, 200, "")
	b["to_account_id"] = 2
	first := hook.request("POST", quickRecordPath, b, 201, "transfer-key")
	eq(t, hook.request("POST", quickRecordPath, b, 201, "transfer-key"), first)
	eq(t, rows(f.get("/webhooks/tokens"))[0].(object)["use_count"], 1)
	eq(t, f.get("/accounts/logs")["total"], 2)
}

func checkNoWebhookTransfer(t *testing.T, f *fixture) {
	t.Helper()
	accounts := rows(f.get("/accounts?include_archived=true"))
	eq(t, accounts[0].(object)["balance_cents"], 10000)
	eq(t, accounts[1].(object)["balance_cents"], 0)
	eq(t, f.get("/transactions")["total"], 0)
	eq(t, f.get("/accounts/logs")["total"], 0)
	eq(t, rows(f.get("/webhooks/tokens"))[0].(object)["use_count"], 0)
}

func TestWebhookPreflightPostgresAccountLock(t *testing.T) {
	allowParallel(t)
	dsn := os.Getenv("LEDGER_TEST_POSTGRES_DSN")
	if dsn == "" {
		t.Skip("requires PostgreSQL row locks")
	}
	pool, err := sql.Open("pgx", dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	for _, test := range []struct {
		name, update string
	}{
		{"source_renamed", "update accounts set name='renamed' where id=1"},
		{"source_archived", "update accounts set is_archived=1 where id=1"},
		{"destination_archived", "update accounts set is_archived=1 where id=2"},
	} {
		t.Run(test.name, func(t *testing.T) {
			f := setup(t)
			f.account("cash", 10000)
			f.account("bank", 0)
			hook := webhookFixture(t, f)
			change, err := pool.Begin()
			if err != nil {
				t.Fatal(err)
			}
			defer change.Rollback()
			if _, err := change.Exec(test.update); err != nil {
				t.Fatal(err)
			}
			b := object{"type": "transfer", "amount_cents": 321, "to_account_id": 2}
			if test.name == "source_renamed" {
				b["account_name"] = "cash"
			}
			done := asyncWebhookRequest(hook, "POST", quickRecordPath, b, "transfer-key")
			// Publish the change only once this request has read the old account
			// and is waiting for our row lock.
			deadline := time.Now().Add(3 * time.Second)
			for {
				var waiting bool
				if err := change.QueryRow("select exists(select 1 from pg_locks where not granted and pg_backend_pid()=any(pg_blocking_pids(pid)))").Scan(&waiting); err != nil {
					t.Fatal(err)
				}
				if waiting {
					break
				}
				if time.Now().After(deadline) {
					t.Fatal("webhook did not wait for account update")
				}
				time.Sleep(10 * time.Millisecond)
			}
			if err := change.Commit(); err != nil {
				t.Fatal(err)
			}
			eq(t, (<-done).Code, 400)
			checkNoWebhookTransfer(t, f)
		})
	}
}

func TestWebhookPreflightRevalidation(t *testing.T) {
	allowParallel(t)
	for _, test := range []struct {
		name, method, path string
		body               object
		want               int
	}{
		{"revoked", "PATCH", "/webhooks/tokens/1", object{"enabled": false}, 401},
		{"provider_disabled", "PUT", "/ai/providers/1", object{"allow_data_upload": false}, 409},
		{"renamed", "PUT", "/accounts/1", object{"name": "已改名"}, 400},
		{"conflicting_writer", "POST", "/transactions", tx("expense", 110, "2026-01-03"), 409},
	} {
		t.Run(test.name, func(t *testing.T) {
			f := setup(t)
			f.account("cash", 10000)
			f.account("bank", 10000)
			hook := webhookFixture(t, f)
			p := holdWebhookProvider(t, f)
			done := asyncWebhookRequest(hook, "POST", quickRecordPath, object{"text": "午餐28.50元", "account_name": "cash"}, "same-key")
			waitForProvider(t, p)
			concurrent := asyncWebhookRequest(f, test.method, test.path, test.body, "same-key")
			select {
			case w := <-concurrent:
				if w.Code != 200 && w.Code != 201 {
					t.Fatalf("%s failed: %d %s", test.name, w.Code, w.Body.String())
				}
			case <-time.After(time.Second):
				p.release()
				<-done
				<-concurrent
				t.Fatal("concurrent change blocked by AI call")
			}
			p.release()
			eq(t, (<-done).Code, test.want)
			eq(t, rows(f.get("/webhooks/tokens"))[0].(object)["use_count"], 0)
			if test.name == "conflicting_writer" {
				eq(t, f.get("/transactions")["total"], 1)
				checkFlowBalance(f, 9890, 1)
			} else {
				eq(t, f.get("/transactions")["total"], 0)
				eq(t, f.get("/accounts/logs")["total"], 0)
			}
		})
	}
}

func TestWebhookPreflightRestoreReusesAccountID(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("cash", 10000)
	hook := webhookFixture(t, f)
	p := holdWebhookProvider(t, f)
	backup := f.get("/backup/export")
	accounts := backup["data"].(object)["accounts"].([]any)
	accounts[0].(object)["name"] = "恢复后的账户"
	done := asyncWebhookRequest(hook, "POST", quickRecordPath, object{"text": "午餐28.50元", "account_id": 1}, "before-restore")
	waitForProvider(t, p)
	f.request("POST", "/backup/restore", backup, 200, "")
	p.release()
	w := <-done
	account := rows(f.get("/accounts"))[0].(object)
	eq(t, account["id"], 1)
	eq(t, account["name"], "恢复后的账户")
	eq(t, rows(f.get("/ai/providers"))[0].(object)["allow_data_upload"], true)
	eq(t, w.Code, 409)
	eq(t, account["balance_cents"], 10000)
	eq(t, f.get("/transactions")["total"], 0)
	eq(t, f.get("/accounts/logs")["total"], 0)
	eq(t, rows(f.get("/webhooks/tokens"))[0].(object)["use_count"], 0)
}
