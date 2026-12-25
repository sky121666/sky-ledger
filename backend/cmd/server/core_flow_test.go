package main

import (
	"fmt"
	"testing"
)

func TestRestoredHistoryCannotReuseDeletedCategory(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("cash", 10000)
	old := f.create("/categories", object{"name": "旧支出分类", "type": "expense"})
	expense := tx("expense", 500, "2026-12-01")
	expense["category_id"] = old["id"]
	f.create("/transactions", expense)
	f.request("DELETE", "/transactions/1", nil, 200, "")
	f.request("DELETE", fmt.Sprintf("/categories/%v", old["id"]), nil, 200, "")
	snapshot := f.get("/backup/export")

	// A fresh target has no local sequence from the removed category.
	dst := setup(t)
	dst.request("POST", "/backup/restore", snapshot, 200, "")
	other := dst.create("/categories", object{"name": "不相关的新支出", "type": "expense"})
	if other["id"] == old["id"] {
		t.Errorf("restored archive reused category %v", old["id"])
	}
	body := historyBody(t, dst.get(trashPath), 0, "restore")
	dst.request("POST", "/transactions/1/restore", body, 409, "")
	eq(t, dst.get("/transactions")["total"], 0)
	eq(t, dst.get(trashPath)["total"], 1)
	eq(t, rows(dst.get("/accounts"))[0].(object)["balance_cents"], 10000)
}
