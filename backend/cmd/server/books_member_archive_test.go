package main

import (
	"io"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func memberArchiveFixture(t *testing.T) (owner, editor *fixture) {
	t.Helper()
	s := setupBooks(t)
	// The same account ID in the identity store stays active throughout.
	s.account("cash", 1000)
	id, family := s.createBook("family")
	family.account("cash", 1000)
	family.account("bank", 2000)
	invite := family.create("/books/invites", object{"name": "成员", "role": "editor"})
	joined := s.as("", "", "").request("POST", "/books/join", object{"code": invite["code"]}, 200, "")
	editor = s.as(id, Str(joined["token"]), JSON(joined["user"].(object)["id"]))
	eq(t, len(rows(editor.get("/accounts"))), 2)
	return family, editor
}

func memberTransfer(from, to int) object {
	b := tx("transfer", 100, "2026-12-20")
	b["account_id"], b["to_account_id"] = from, to
	return b
}

func TestBooksMemberArchiveDuringUpload(t *testing.T) {
	allowParallel(t)
	for _, test := range []struct {
		name string
		body object
	}{
		{"expense", tx("expense", 100, "2026-12-20")},
		{"income", tx("income", 100, "2026-12-20")},
		{"transfer_source", memberTransfer(1, 2)},
		{"transfer_destination", memberTransfer(2, 1)},
	} {
		t.Run(test.name, func(t *testing.T) {
			owner, editor := memberArchiveFixture(t)
			reader, writer := io.Pipe()
			defer writer.Close()
			req := httptest.NewRequest("POST", "/api/v1/transactions", reader)
			req.Header.Set("Authorization", "Bearer "+editor.token)
			done := make(chan *httptest.ResponseRecorder, 1)
			go func() {
				defer reader.Close()
				rec := httptest.NewRecorder()
				editor.r.ServeHTTP(rec, req)
				done <- rec
			}()
			// The editor has passed the initial guard and started uploading.
			if _, err := io.WriteString(writer, " "); err != nil {
				t.Fatal(err)
			}
			owner.request("PUT", "/accounts/1", object{"is_archived": true}, 200, "")
			if _, err := io.WriteString(writer, JSON(test.body)); err != nil {
				t.Fatal(err)
			}
			_ = writer.Close()
			select {
			case rec := <-done:
				if rec.Code != 409 {
					t.Errorf("got %d want 409: %s", rec.Code, rec.Body)
				} else {
					app := Decode(rec.Body.String())["error"].(object)
					eq(t, app["code"], "409")
					if !strings.Contains(Str(app["message"]), "已归档") {
						t.Errorf("missing archive reason: %v", app)
					}
				}
			case <-time.After(5 * time.Second):
				t.Fatal("member save blocked")
			}
			eq(t, owner.get("/transactions")["total"], 0)
			eq(t, owner.get("/accounts/logs")["total"], 0)
			accounts := rows(owner.get("/accounts?include_archived=true"))
			eq(t, accounts[0].(object)["balance_cents"], 1000)
			eq(t, accounts[1].(object)["balance_cents"], 2000)
		})
	}
}

func TestBooksMemberArchiveSync(t *testing.T) {
	allowParallel(t)
	owner, editor := memberArchiveFixture(t)
	owner.request("PUT", "/accounts/1", object{"is_archived": true}, 200, "")
	active := tx("income", 55, "2026-12-20")
	active["account_id"] = 2
	batch := object{"operations": []object{
		{"op_id": "expense", "action": "create", "payload": tx("expense", 10, "2026-12-20")},
		{"op_id": "source", "action": "create", "payload": memberTransfer(1, 2)},
		{"op_id": "destination", "action": "create", "payload": memberTransfer(2, 1)},
		{"op_id": "active", "action": "create", "payload": active},
	}}
	first := editor.request("POST", "/transactions/sync", batch, 200, "")
	results := first["results"].([]any)
	eq(t, len(results), 4)
	for _, item := range results[:3] {
		res := item.(object)
		if res["status"] != "conflict" || !strings.Contains(Str(res["message"]), "已归档") || res["transaction"] != nil {
			t.Errorf("expected archive conflict: %v", res)
		}
	}
	eq(t, results[3].(object)["status"], "applied")
	eq(t, owner.get("/transactions")["total"], 1)
	eq(t, owner.get("/accounts/logs")["total"], 1)
	accounts := rows(owner.get("/accounts?include_archived=true"))
	eq(t, accounts[0].(object)["balance_cents"], 1000)
	eq(t, accounts[1].(object)["balance_cents"], 2055)
	owner.request("PUT", "/accounts/1", object{"is_archived": false}, 200, "")
	eq(t, editor.request("POST", "/transactions/sync", batch, 200, ""), first)
}

func TestBooksMemberArchiveReplayAndScope(t *testing.T) {
	allowParallel(t)
	owner, editor := memberArchiveFixture(t)
	expense := tx("expense", 100, "2026-12-20")
	original := editor.request("POST", "/transactions", expense, 201, "expense-key")
	transfer := memberTransfer(2, 1)
	transfer["client_key"] = "transfer-key"
	op := object{"op_id": "transfer", "action": "create", "payload": transfer}
	batch := object{"operations": []object{op}}
	first := editor.request("POST", "/transactions/sync", batch, 200, "")
	result := first["results"].([]any)[0].(object)
	eq(t, result["status"], "applied")

	owner.request("PUT", "/accounts/1", object{"is_archived": true}, 200, "")
	eq(t, editor.request("POST", "/transactions", expense, 201, "expense-key"), original)
	eq(t, editor.request("POST", "/transactions/sync", batch, 200, ""), first)
	op["op_id"] = "retry"
	retry := editor.request("POST", "/transactions/sync", batch, 200, "")["results"].([]any)[0].(object)
	eq(t, retry["status"], "duplicate_ignored")
	eq(t, retry["transaction"], result["transaction"])
	eq(t, owner.get("/transactions")["total"], 2)
	eq(t, owner.get("/accounts/logs")["total"], 3)

	// Owner postings and linked refunds retain their existing semantics.
	owner.create("/transactions", tx("income", 30, "2026-12-20"))
	refund := tx("income", 25, "2026-12-20")
	refund["refund_of_id"] = original["id"]
	editor.create("/transactions", refund)
	eq(t, owner.get("/transactions")["total"], 4)
}
