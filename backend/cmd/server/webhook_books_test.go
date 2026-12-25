package main

import (
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"testing"
)

func firstWebhookToken(t *testing.T, f *fixture) string {
	t.Helper()
	f.account("cash", 1000)
	res := f.create("/webhooks/tokens", object{"name": "快捷记账", "default_account_id": 1})
	eq(t, res["item"].(object)["id"], 1)
	return Str(res["token"])
}

func TestInboundWebhookBookIsolation(t *testing.T) {
	allowParallel(t)
	s := setupBooks(t)
	aID, a := s.createBook("family")
	bID, b := s.createBook("work")
	aToken := firstWebhookToken(t, a)
	bToken := firstWebhookToken(t, b)
	mainToken := firstWebhookToken(t, s.fixture)
	const path = "/webhooks/quick-record"
	body := object{"amount_cents": 10}
	hook := s.as(aID, aToken, "")
	for range 60 {
		hook.request("POST", path, body, 201, "replay")
	}
	hook.request("POST", path, body, 429, "")
	s.as(bID, aToken, "").request("POST", path, body, 401, "")
	s.as("", bToken, "").request("POST", path, body, 401, "")
	s.as(bID, bToken, "").create(path, body)
	s.as("", mainToken, "").create(path, body)
	other := Str(a.create("/webhooks/tokens", object{"name": "另一枚令牌"})["token"])
	s.as(aID, other, "").create(path, body)
	hook.request("POST", path, body, 429, "")
	eq(t, a.get("/transactions")["total"], 2)
	eq(t, b.get("/transactions")["total"], 1)
	eq(t, s.get("/transactions")["total"], 1)
}

func TestInboundWebhookConcurrentLimit(t *testing.T) {
	allowParallel(t)
	s := setupBooks(t)
	id, book := s.createBook("work")
	hook := s.as(id, firstWebhookToken(t, book), "")
	for range 59 {
		hook.request("POST", "/webhooks/quick-record", object{"amount_cents": 1}, 201, "replay")
	}
	var ready, done sync.WaitGroup
	var responses [16]*httptest.ResponseRecorder
	ready.Add(len(responses))
	for i := range responses {
		done.Go(func() {
			r := httptest.NewRequest("POST", "/api/v1/webhooks/quick-record", strings.NewReader(`{"amount_cents":1}`))
			r.Header.Set("Authorization", "Bearer "+hook.token)
			responses[i] = httptest.NewRecorder()
			ready.Done()
			ready.Wait()
			hook.r.ServeHTTP(responses[i], r)
		})
	}
	done.Wait()
	created := 0
	for _, w := range responses {
		switch w.Code {
		case 201:
			created++
		case 429:
			if wait, err := strconv.Atoi(w.Header().Get("Retry-After")); err != nil || wait < 1 {
				t.Fatal("expected a positive Retry-After")
			}
		default:
			t.Fatalf("unexpected webhook status %d", w.Code)
		}
	}
	eq(t, created, 1)
	eq(t, book.get("/transactions")["total"], 2)
	eq(t, rows(book.get("/webhooks/tokens"))[0].(object)["use_count"], 2)
}
