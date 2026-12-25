package main

import (
	"fmt"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"
)

func otherLogin(f *fixture) *fixture {
	f.t.Helper()
	other := &fixture{t: f.t, r: f.r}
	login := other.request("POST", "/auth/login", object{
		"username": "Sky", "password": "abcdef", "device_name": "日用手机", "platform": "iOS",
	}, 200, "")
	other.token = Str(login["token"])
	if other.token == "" || other.cookie == nil || other.token == f.token {
		f.t.Fatal("login did not issue an independent session")
	}
	return other
}

func TestDevicesSyncActivityAndRemoteRevocation(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("cash", 1000)
	other := otherLogin(f)
	sessions := func() (object, object) {
		t.Helper()
		devices := rows(f.get("/auth/devices"))
		eq(t, len(devices), 2)
		self, phone := devices[0].(object), devices[1].(object)
		eq(t, self["is_current"], true)
		eq(t, phone["is_current"], false)
		eq(t, phone["device_name"], "日用手机")
		eq(t, self["last_sync_at"], nil)
		return self, phone
	}
	_, phone := sessions()
	eq(t, phone["last_sync_at"], nil)
	start := Str(phone["last_active_at"])
	other.get("/accounts")
	other.request("POST", "/transactions/sync", object{"operations": []object{}}, 200, "")
	rejected := object{"operations": []object{{"op_id": "refused-dev", "action": "create"}}}
	res := other.request("POST", "/transactions/sync", rejected, 200, "")
	eq(t, res["results"].([]any)[0].(object)["status"], "error")
	_, phone = sessions()
	eq(t, phone["last_sync_at"], nil)
	op := object{"operations": []object{
		{"op_id": "device-paid", "action": "create", "client_key": "device-paid", "payload": tx("expense", 25, "2026-03-05")},
	}}
	res = other.request("POST", "/transactions/sync", op, 200, "")
	eq(t, res["results"].([]any)[0].(object)["status"], "applied")
	_, phone = sessions()
	synced := Str(phone["last_sync_at"])
	if _, err := time.Parse(time.RFC3339, synced); err != nil || Str(phone["last_active_at"]) < synced || synced < start {
		t.Fatal("expected a committed sync timestamp on the submitting device")
	}
	other.get("/accounts")
	other.request("POST", "/transactions/sync", rejected, 200, "")
	_, phone = sessions()
	eq(t, phone["last_sync_at"], synced)
	if backup := JSON(f.get("/backup/export")); strings.Contains(backup, "auth_sessions") || strings.Contains(backup, "日用手机") || strings.Contains(backup, other.token) {
		t.Fatal("business backup leaked a session")
	}
	f.request("DELETE", fmt.Sprintf("/auth/devices/%v", phone["id"]), nil, 200, "")
	other.request("POST", "/transactions/sync", op, 401, "")
	other.request("GET", "/accounts", nil, 401, "")
	eq(t, other.get("/auth/status")["authenticated"], false)
	other.token = ""
	other.request("GET", "/accounts", nil, 401, "")
	other.request("POST", "/transactions/sync", op, 401, "")
	eq(t, len(rows(f.get("/auth/devices"))), 1)
	eq(t, rows(f.get("/accounts"))[0].(object)["balance_cents"], 975)
}

type delayedDeviceBody struct {
	*strings.Reader
	ready, release chan struct{}
	once           sync.Once
}

func (body *delayedDeviceBody) Read(buf []byte) (int, error) {
	body.once.Do(func() { close(body.ready); <-body.release })
	return body.Reader.Read(buf)
}

func TestDevicesRevokedWhileReadingBody(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("cash", 0)
	other := otherLogin(f)
	body := &delayedDeviceBody{Reader: strings.NewReader(JSON(tx("income", 100, "2026-03-05"))), ready: make(chan struct{}), release: make(chan struct{})}
	release := sync.OnceFunc(func() { close(body.release) })
	defer release()
	r := httptest.NewRequest("POST", "/api/v1/transactions", body)
	r.Header.Set("Authorization", "Bearer "+other.token)
	done := make(chan int, 1)
	go func() {
		w := httptest.NewRecorder()
		f.r.ServeHTTP(w, r)
		done <- w.Code
	}()
	select {
	case <-body.ready:
	case code := <-done:
		t.Fatalf("request exited before reading body: %d", code)
	case <-time.After(5 * time.Second):
		t.Fatal("did not begin reading body")
	}
	out := f.request("POST", "/auth/devices/logout-others", nil, 200, "")
	eq(t, out["revoked"], 1)
	release()
	select {
	case code := <-done:
		eq(t, code, 401)
	case <-time.After(5 * time.Second):
		t.Fatal("revocation blocked the request")
	}
	eq(t, rows(f.get("/accounts"))[0].(object)["balance_cents"], 0)
}

func TestDevicesOwnerSessionSpansBooks(t *testing.T) {
	allowParallel(t)
	s := setupBooks(t)
	id, book := s.createBook("work")
	book.account("cash", 0)
	login := s.as("", "", "").request("POST", "/auth/login", object{"username": "Owner", "password": "abcdef", "device_name": "独立账本客户端"}, 200, "")
	other := s.as(id, Str(login["token"]), "1")
	res := other.request("POST", "/transactions/sync", object{"operations": []object{
		{"op_id": "cross-book", "action": "create", "client_key": "cross-book", "payload": tx("income", 25, "2026-03-05")},
	}}, 200, "")
	eq(t, res["results"].([]any)[0].(object)["status"], "applied")
	view := rows(s.get("/auth/devices"))
	eq(t, len(view), 2)
	second := view[1].(object)
	eq(t, second["device_name"], "独立账本客户端")
	if second["last_sync_at"] == nil {
		t.Fatal("sync in another book did not update owner identity")
	}
	eq(t, rows(other.get("/auth/devices"))[0].(object)["id"], second["id"])
	s.request("DELETE", "/auth/devices/"+JSON(second["id"]), nil, 200, "")
	other.request("GET", "/accounts", nil, 401, "")
	other.request("GET", "/auth/devices", nil, 401, "")
	eq(t, rows(book.get("/accounts"))[0].(object)["balance_cents"], 25)
	eq(t, len(rows(s.get("/accounts"))), 0)
}
