package main

import (
	"fmt"
	"testing"
)

func TestImportReplacementInvalidatesPreviews(t *testing.T) {
	allowParallel(t)
	for name, req := range map[string]object{
		"wechat": wechatBill("零钱", "WX-1234"),
		"alipay": {"default_account_id": 1, "csv_content": "交易创建时间,交易对方,商品说明,收/支,金额,交易状态,交易号\n2026-12-19,茶铺,鲜果,支出,12.34,交易成功,A2"},
		"sky":    {"csv_content": "occurred_on,type,amount_cents,account_id\n2026-12-19,income,100,1"},
	} {
		t.Run(name, func(t *testing.T) {
			f := setup(t)
			f.account("cash", 10000)
			before := f.get("/backup/export")
			previewCSV(f, req)
			saved := f.request("POST", importPath, req, 200, "")
			eq(t, saved["imported"], 1)
			path := fmt.Sprintf("%s/%v", batchPath, saved["batch_id"])
			undo := importUndoBody(f, path)
			after := f.get("/backup/export")
			f.request("POST", "/backup/restore", before, 200, "")
			f.request("POST", importPath, req, 409, "")
			eq(t, f.get("/transactions")["total"], 0)
			f.request("POST", "/backup/restore", after, 200, "")
			f.request("POST", path+"/undo", undo, 409, "")
			eq(t, f.request("POST", path+"/undo", importUndoBody(f, path), 200, "")["undone"], 1)
		})
	}
}

func TestImportClearInvalidatesOnlySelectedBook(t *testing.T) {
	allowParallel(t)
	s := setupBooks(t)
	_, second := s.createBook("family")
	second.account("bank", 10000)
	seed := func() {
		t.Helper()
		// Reproduce even the same account ID and balance after a reset.
		if _, err := s.root.RW.Exec("insert into accounts(id,name,type,initial_balance_cents,balance_cents) values(1,'bank','bank',10000,10000)"); err != nil {
			t.Fatal(err)
		}
	}
	seed()
	in := wechatBill("零钱", "WX-1234")
	other := wechatBill("零钱", "WX-1234")
	previewCSV(s.fixture, in)
	previewCSV(second, other)
	bill := bankRequestFor(bankCSVHead+"2026-12-10,支出,12.50,备注,BANK-1250", 8750)
	old := previewBank(s.fixture, bill, "create")
	if previewBank(s.fixture, bill, "create")["preview_token"] == old["preview_token"] {
		t.Fatal("bank preview reused the previous token")
	}
	s.request("POST", "/backup/clear-data", object{}, 200, "")
	seed()
	s.request("POST", "/bank/confirm", bill, 409, "")
	s.request("POST", importPath, in, 409, "")
	eq(t, s.get("/transactions")["total"], 0)
	eq(t, second.request("POST", importPath, other, 200, "")["imported"], 1)
	previewCSV(s.fixture, in)
	eq(t, s.request("POST", importPath, in, 200, "")["imported"], 1)
}
