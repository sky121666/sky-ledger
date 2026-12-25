package main

import (
	"fmt"
	"testing"
)

func transactionVersions(f *fixture) object {
	f.t.Helper()
	out := object{}
	for _, raw := range rows(f.get("/transactions")) {
		row := raw.(object)
		out[fmt.Sprint(row["id"])] = row["updated_at"]
	}
	return out
}

func TestBatchSelectionVersions(t *testing.T) {
	allowParallel(t)
	for _, action := range []string{"delete", "update"} {
		t.Run(action, func(t *testing.T) {
			f := setup(t)
			f.account("bank", 50000)
			expense := tx("expense", 10000, "2026-12-01")
			old := f.create("/transactions", expense)
			for i := 1; i < 4; i++ {
				f.create("/transactions", tx("expense", int64(i)*100, "2026-12-02"))
			}
			versions := transactionVersions(f)
			expense["amount_cents"] = 20000
			current := f.request("PUT", "/transactions/1", expense, 200, "")
			if old["updated_at"] == current["updated_at"] {
				t.Fatal("expected a new version")
			}
			f.request("DELETE", "/transactions/4", nil, 200, "")
			path := "/transactions/batch-" + action
			req := object{"ids": []int64{1}}
			if action == "update" {
				req["add_tags"] = []string{"确认"}
			}
			f.request("POST", path, req, 400, "")
			eq(t, f.get("/transactions")["total"], 3)
			req["ids"] = []int64{4, 3, 2, 1, 2}
			delete(versions, "3")
			req["base_versions"] = versions
			res := f.request("POST", path, req, 200, "")
			eq(t, res[action+"d"], 1)
			conflicts := res["conflicts"].([]any)
			eq(t, len(conflicts), 3)
			eq(t, conflicts[0].(object)["server_transaction"], current)
			eq(t, conflicts[1].(object)["id"], 3)
			eq(t, conflicts[2].(object)["id"], 4)
			eq(t, conflicts[2].(object)["server_transaction"], nil)
			after := f.get("/transactions")
			if action == "delete" {
				eq(t, after["total"], 2)
				eq(t, rows(f.get("/accounts"))[0].(object)["balance_cents"], 29800)
			} else {
				eq(t, after["total"], 3)
				eq(t, rows(after)[1].(object)["tags"], []string{"确认"})
				eq(t, rows(f.get("/accounts"))[0].(object)["balance_cents"], 29700)
			}
			eq(t, rows(after)[0].(object)["tags"], []string{})
			eq(t, rows(after)[len(rows(after))-1], current)
			req["ids"] = []int64{1}
			versions["1"] = " "
			eq(t, f.request("POST", path, req, 200, "")[action+"d"], 0)
			versions["1"] = current["updated_at"]
			eq(t, f.request("POST", path, req, 200, "")[action+"d"], 1)
		})
	}
}
