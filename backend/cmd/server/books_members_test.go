package main

import (
	"fmt"
	"io"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestBooksMemberPermissions(t *testing.T) {
	allowParallel(t)
	s := setupBooks(t)
	id, family := s.createBook("family")
	otherID, other := s.createBook("family")
	family.account("cash", 1000)
	s.request("POST", "/books/invites", object{"name": "成员", "role": "editor"}, 403, "")
	family.request("POST", "/books/invites", object{"name": "成员", "role": "owner"}, 400, "")
	invite := family.create("/books/invites", object{"name": "成员", "role": "viewer"})
	eq(t, invite["member"].(object)["status"], "pending")
	memberPath := "/books/members/" + JSON(invite["member"].(object)["id"])
	req := object{"code": invite["code"]}
	anon := s.as("", "", "")
	joined := anon.request("POST", "/books/join", req, 200, "")
	if anon.cookie == nil || !anon.cookie.HttpOnly || Str(joined["token"]) == s.token || anon.cookie.Value != joined["token"] {
		t.Fatal("join must issue an independent HttpOnly session")
	}
	eq(t, anon.get("/auth/status")["book"], joined["book"])
	eq(t, anon.get("/auth/profile"), joined["user"])
	eq(t, anon.get("/auth/preferences")["theme"], "stone")
	eq(t, rows(family.get("/books/members"))[0].(object)["status"], "active")
	s.as("", "", "").request("POST", "/books/join", req, 400, "")
	token := Str(joined["token"])
	user := JSON(joined["user"].(object)["id"])
	if user == "1" {
		t.Fatal("member and owner share a profile ID")
	}
	member := s.as(id, token, user)
	eq(t, member.get("/books"), object{"current_id": id, "items": []any{joined["book"]}})
	eq(t, len(rows(anon.get("/accounts"))), 1)
	eq(t, len(rows(member.get("/accounts"))), 1)
	eq(t, member.get("/widgets/bundle")["tx_count"], 0)
	if raw := JSON(family.get("/books/members")); strings.Contains(raw, token) || strings.Contains(raw, Str(invite["code"])) ||
		strings.Contains(raw, "hash") {
		t.Fatal("member list exposed credential material")
	}
	s.as(id, token, "1").request("GET", "/accounts", nil, 401, "")
	oldTab := s.as(id, "", user)
	oldTab.cookie = s.cookie
	oldTab.request("POST", "/transactions", tx("income", 25, "2026-03-05"), 401, "")
	oldTab.request("POST", "/auth/logout", nil, 401, "")
	s.as(id, s.token, user).request("POST", "/transactions", object{}, 401, "")
	s.as("main", token, user).request("GET", "/books", nil, 403, "")
	s.as(otherID, token, user).request("GET", "/accounts", nil, 403, "")
	other.request("PUT", memberPath, object{"role": "editor"}, 404, "")
	other.request("DELETE", memberPath, nil, 404, "")
	b := tx("expense", 25, "2026-03-05")
	member.request("POST", "/transactions", b, 403, "")
	op := object{"op_id": "member-entry", "action": "create", "payload": b}
	sync := object{"operations": []object{op}}
	member.request("POST", "/transactions/sync", sync, 403, "")
	family.request("PUT", memberPath, object{"role": "editor"}, 200, "")
	eq(t, member.get("/auth/status")["book"].(object)["role"], "editor")
	member.create("/transactions", b)
	member.request("POST", "/transactions/sync", object{"operations": []object{
		op, {"action": "delete", "transaction_id": 1, "force": true, "op_id": "abuse"},
	}}, 403, "")
	eq(t, family.get("/transactions")["total"], 1)
	member.request("POST", "/transactions/sync", sync, 200, "")
	eq(t, family.get("/transactions")["total"], 2)
	eq(t, s.get("/transactions")["total"], 0)
	for _, route := range []string{
		"GET /books/members", "POST /books", "POST /books/invites", "DELETE " + memberPath,
		"GET /auth/devices", "POST /auth/password", "PUT /auth/profile", "PUT /auth/preferences",
		"GET /ai/providers", "GET /notifications/channels", "GET /webhooks/tokens", "POST /webhooks/quick-record",
		"POST /accounts", "POST /accounts/1/adjust", "GET /backup/export", "POST /backup/clear-data",
		"POST /backup/restore", "POST /backup/seed-demo", "PUT /transactions/1", "DELETE /transactions/1",
		"POST /transactions/batch-delete", "POST /transactions/1/purge", "POST /transactions/1/rollback",
		"POST /recurring/run-due", "GET /backup/remote/config", "POST /backup/remote/restore",
	} {
		method, path, _ := strings.Cut(route, " ")
		member.request(method, path, nil, 403, "")
	}
	family.request("PUT", memberPath, object{"role": "viewer"}, 200, "")
	member.request("POST", "/transactions", b, 403, "")
	family.request("DELETE", memberPath, nil, 200, "")
	member.cookie = s.cookie
	member.request("GET", "/accounts", nil, 401, "")
	eq(t, anon.get("/auth/status")["authenticated"], false)
	eq(t, len(rows(family.get("/books/members"))), 0)
	eq(t, rows(family.get("/accounts"))[0].(object)["balance_cents"], 950)
}

func TestBooksInviteAndSessionLifetime(t *testing.T) {
	allowParallel(t)
	s := setupBooks(t)
	id, family := s.createBook("family")
	newInvite := func() object {
		return family.create("/books/invites", object{"name": "成员", "role": "editor"})
	}
	first := newInvite()
	family.request("DELETE", "/books/members/"+JSON(first["member"].(object)["id"]), nil, 200, "")
	s.as("", "", "").request("POST", "/books/join", object{"code": first["code"]}, 400, "")
	expire := func() {
		if _, err := s.root.RW.Exec("update book_members set expires_at=? where book_id=?", "2020-01-01T00:00:00Z", id); err != nil {
			t.Fatal(err)
		}
	}
	stale := newInvite()
	expire()
	s.as("", "", "").request("POST", "/books/join", object{"code": stale["code"]}, 400, "")
	eq(t, rows(family.get("/books/members"))[0].(object)["status"], "expired")
	code := newInvite()["code"]
	type result struct {
		status int
		token  string
	}
	done := make(chan result, 2)
	for range 2 {
		go func() {
			r := httptest.NewRequest("POST", "/api/v1/books/join", strings.NewReader(JSON(object{"code": code})))
			w := httptest.NewRecorder()
			s.r.ServeHTTP(w, r)
			done <- result{w.Code, Str(Decode(w.Body.String())["token"])}
		}()
	}
	a, b := <-done, <-done
	if a.status == 400 {
		a, b = b, a
	}
	eq(t, a.status, 200)
	eq(t, b.status, 400)
	member := s.as(id, a.token, "")
	member.get("/accounts")
	expire()
	member.request("GET", "/accounts", nil, 401, "")
	valid := newInvite()
	join := s.as("", "", "").request("POST", "/books/join", object{"code": valid["code"]}, 200, "")
	member = s.as(id, Str(join["token"]), "")
	member.request("POST", "/auth/logout", nil, 200, "")
	member.request("GET", "/accounts", nil, 401, "")
	eq(t, s.get("/auth/status")["authenticated"], true)
}

func TestBooksRevocationDuringUpload(t *testing.T) {
	allowParallel(t)
	s := setupBooks(t)
	id, family := s.createBook("family")
	family.account("cash", 0)
	for _, revoke := range []bool{false, true} {
		invite := family.create("/books/invites", object{"name": "编辑", "role": "editor"})
		joined := s.as("", "", "").request("POST", "/books/join", object{"code": invite["code"]}, 200, "")
		path := fmt.Sprintf("/books/members/%v", invite["member"].(object)["id"])
		reader, writer := io.Pipe()
		defer writer.Close()
		r := httptest.NewRequest("POST", "/api/v1/transactions", reader)
		r.Header.Set("Authorization", "Bearer "+Str(joined["token"]))
		r.Header.Set("X-Book-ID", id)
		done := make(chan int, 1)
		go func() {
			defer reader.Close()
			w := httptest.NewRecorder()
			s.r.ServeHTTP(w, r)
			done <- w.Code
		}()
		if _, err := io.WriteString(writer, " "); err != nil {
			t.Fatal(err)
		}
		want := 403
		if revoke {
			family.request("DELETE", path, nil, 200, "")
			want = 401
		} else {
			family.request("PUT", path, object{"role": "viewer"}, 200, "")
		}
		if _, err := io.WriteString(writer, JSON(tx("income", 99, "2026-03-05"))); err != nil {
			t.Fatal(err)
		}
		_ = writer.Close()
		select {
		case got := <-done:
			eq(t, got, want)
		case <-time.After(5 * time.Second):
			t.Fatal("pending member request blocked")
		}
	}
	eq(t, family.get("/transactions")["total"], 0)
}
