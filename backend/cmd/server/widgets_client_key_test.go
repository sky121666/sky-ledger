package main

import "testing"

func TestWidgetsRecentTransactionClientKey(t *testing.T) {
	allowParallel(t)
	s := setupBooks(t)
	id, family := s.createBook("family")
	family.account("cash", 10000)
	family.create("/transactions", tx("expense", 100, "2026-12-19"))
	family.request("POST", "/transactions", tx("expense", 1850, "2026-12-20"), 201, "fixture-1")

	const path = "/widgets/bundle?month=2026-12"
	recent := family.get(path)["recent_transactions"].([]any)
	eq(t, len(recent), 2)
	if _, ok := recent[1].(object)["client_key"]; ok {
		t.Fatal("transaction without an idempotency key should omit client_key")
	}

	invite := family.create("/books/invites", object{"name": "成员", "role": "viewer"})
	joined := s.as("", "", "").request("POST", "/books/join", object{"code": invite["code"]}, 200, "")
	token, user := Str(joined["token"]), JSON(joined["user"].(object)["id"])
	member := s.as(id, token, user)
	eq(t, rows(member.get("/transactions?month=2026-12"))[0].(object)["client_key"], "fixture-1")
	s.as("main", token, user).request("GET", path, nil, 403, "")
	eq(t, recent[0].(object)["client_key"], "fixture-1")
	eq(t, member.get(path)["recent_transactions"], recent)
}
