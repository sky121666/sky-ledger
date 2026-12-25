package main

import (
	"fmt"
	"strings"
	"testing"
)

func testCategoryRule(field, mode, pattern string, category, priority int) object {
	return object{"field": field, "mode": mode, "pattern": pattern, "category_id": category, "type": "expense", "priority": priority, "enabled": true}
}

func ruleEntry(text string, amount int64) object {
	in := tx("expense", amount, "2026-12-18")
	in["remark"] = text
	return in
}

func TestRulesValidationOrderAndQuickEntry(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("cash", 100000)
	f.account("bank", 0)
	for key, bad := range map[string]any{"field": "amount", "mode": "regexp", "category_id": 9, "priority": 0, "type": "transfer", "enabled": nil, "pattern": "  "} {
		r := testCategoryRule("merchant", "exact", "Cup", 2, 3)
		r[key] = bad
		f.request("POST", "/rules", r, 400, "")
	}
	f.request("POST", "/rules", testCategoryRule("description", "contains", strings.Repeat("茶", 121), 1, 3), 400, "")
	f.request("POST", "/rules", testCategoryRule("description", "contains", "茶", 999999, 3), 400, "")
	low := testCategoryRule("description", "contains", "拿铁", 1, 5)
	high := testCategoryRule("merchant", "exact", "  Cup  ", 2, 50)
	f.create("/rules", low)
	top := f.create("/rules", high)
	eq(t, top["pattern"], "Cup")
	f.create("/rules", testCategoryRule("merchant", "contains", "cu", 3, 50))
	eq(t, rows(f.get("/rules"))[0], top)
	b := ruleEntry(" cuP · 冰拿铁 ", 1899)
	b["category_id"] = 4
	explicit := f.create("/transactions", b)
	eq(t, explicit["category_id"], 4)
	b["use_category_rules"] = true
	auto := f.request("POST", "/transactions", b, 201, "rule-cup")
	eq(t, auto["category_id"], 2)
	eq(t, auto["amount_cents"], 1899)
	eq(t, auto["suspect_of_id"], explicit["id"])
	eq(t, f.request("PUT", "/transactions/1", b, 200, "")["category_id"], 4)
	if strings.Contains(JSON(f.get("/transactions/2/history")), "use_category_rules") {
		t.Fatal("request flag leaked to history")
	}
	eq(t, f.create("/transactions", ruleEntry("茶铺 · 热拿铁", 1300))["category_id"], 1)
	eq(t, f.create("/transactions", ruleEntry("拿铁 · 别的描述", 1201))["category_id"], nil)
	income := ruleEntry("cup", 100)
	income["type"] = "income"
	eq(t, f.create("/transactions", income)["category_id"], nil)
	ir := testCategoryRule("merchant", "exact", "cup", 9, 2)
	ir["type"] = "income"
	f.create("/rules", ir)
	eq(t, f.create("/transactions", income)["category_id"], 9)
	income["refund_of_id"] = 1
	eq(t, f.create("/transactions", income)["category_id"], nil)
	transfer := ruleEntry("cup", 300)
	transfer["type"], transfer["to_account_id"] = "transfer", 2
	eq(t, f.create("/transactions", transfer)["category_id"], nil)
	high["base_updated_at"], high["enabled"] = top["updated_at"], false
	updated := f.request("PUT", "/rules/2", high, 200, "")
	eq(t, updated["enabled"], false)
	f.request("PUT", "/rules/2", high, 409, "")
	eq(t, f.create("/transactions", ruleEntry("Cup", 400))["category_id"], 3)
	eq(t, f.request("POST", "/transactions", b, 201, "rule-cup"), auto)
	f.request("DELETE", "/rules/2", object{"base_updated_at": top["updated_at"]}, 409, "")
	f.request("DELETE", "/rules/2", object{"base_updated_at": updated["updated_at"]}, 200, "")
	eq(t, len(rows(f.get("/rules"))), 3)
}

func TestRulesSyncReplayAfterRuleChange(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("cash", 6000)
	r := testCategoryRule("merchant", "exact", "无名店", 2, 5)
	saved := f.create("/rules", r)
	payload := ruleEntry("无名店", 1234)
	payload["category_id"], payload["use_category_rules"] = 1, true
	op := object{"op_id": "v1", "client_key": "offline-rule", "action": "create", "payload": payload}
	sync := func() object {
		result := f.request("POST", "/transactions/sync", object{"operations": []object{op}}, 200, "")
		return result["results"].([]any)[0].(object)
	}
	first := sync()
	eq(t, first["transaction"].(object)["category_id"], 2)
	r["category_id"], r["base_updated_at"] = 3, saved["updated_at"]
	f.request("PUT", "/rules/1", r, 200, "")
	eq(t, sync(), first)
	delete(payload, "use_category_rules")
	eq(t, sync()["status"], "conflict")
	op["op_id"] = "v2"
	second := sync()
	eq(t, second["status"], "duplicate_ignored")
	eq(t, second["transaction"], first["transaction"])
	eq(t, rows(f.get("/accounts"))[0].(object)["balance_cents"], 4766)
}

func ruleSelections(rows []any) object {
	items := []object{}
	for _, raw := range rows {
		r := raw.(object)
		items = append(items, object{"id": r["id"], "base_updated_at": r["updated_at"], "preview_token": r["preview_token"]})
	}
	return object{"confirm": true, "items": items}
}

func TestRulesHistoryAtomicPreviewAndRollback(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("cash", 10000)
	first := ruleEntry("茶园", 1001)
	f.create("/transactions", first)
	second := ruleEntry("茶园 · 绿茶", 1001)
	f.create("/transactions", second)
	third := ruleEntry("茶园", 300)
	third["category_id"] = 4
	f.create("/transactions", third)
	f.create("/transactions", ruleEntry("别家", 100))
	r := testCategoryRule("merchant", "exact", "茶园", 3, 5)
	saved := f.create("/rules", r)
	f.request("GET", "/rules/preview?tx=-2", nil, 400, "")
	eq(t, len(rows(f.get("/rules/preview?tx=3"))), 0)
	eq(t, len(rows(f.get("/rules/preview?before_id=2"))), 1)
	preview := func() object {
		res := rows(f.get("/rules/preview"))
		eq(t, len(res), 2)
		eq(t, res[0].(object)["id"], 2)
		eq(t, res[1].(object)["amount_cents"], 1001)
		return ruleSelections(res)
	}
	apply := func(req object, want int) object { return f.request("POST", "/rules/apply", req, want, "") }
	old := preview()
	old["confirm"] = false
	apply(old, 400)
	old["confirm"] = true
	item := old["items"].([]object)[0]
	apply(object{"confirm": true, "items": []object{item, item}}, 400)
	r["base_updated_at"], r["category_id"] = saved["updated_at"], 2
	f.request("PUT", "/rules/1", r, 200, "")
	apply(old, 409)
	stale := preview()
	f.request("PUT", "/transactions/2", second, 200, "")
	apply(stale, 409)
	tampered := preview()
	tampered["items"].([]object)[0]["preview_token"] = strings.Repeat("0", 64)
	apply(tampered, 409)
	eq(t, f.get("/transactions/1/history")["total"], 1)
	before := f.get("/accounts")
	beforeLogs := len(rows(f.get("/accounts/logs?account_id=1")))
	req := preview()
	eq(t, apply(req, 200)["updated"], 2)
	apply(req, 409)
	eq(t, len(rows(f.get("/rules/preview"))), 0)
	eq(t, f.get("/accounts"), before)
	eq(t, len(rows(f.get("/accounts/logs?account_id=1"))), beforeLogs)
	for i := 1; i <= 2; i++ {
		h := f.get(fmt.Sprintf("/transactions/%d/history", i))
		eq(t, h["current"].(object)["category_id"], 2)
		eq(t, h["current"].(object)["amount_cents"], 1001)
		eq(t, rows(h)[0].(object)["changes"], []string{"category_id"})
		if i == 2 {
			eq(t, h["current"].(object)["suspect_of_id"], 1)
		}
	}
	h := f.get("/transactions/1/history")
	back := f.request("POST", "/transactions/1/rollback", historyBody(t, h, 0, "rollback"), 200, "")
	eq(t, back["category_id"], nil)
	eq(t, len(rows(f.get("/rules/preview?tx=1"))), 1)
	f.request("DELETE", "/transactions/3", nil, 200, "")
	restore := historyBody(t, f.get("/transactions/trash"), 0, "restore")
	eq(t, f.request("POST", "/transactions/3/restore", restore, 200, "")["category_id"], 4)
}

func TestRulesBillsKeepOriginalDedupAndManualChoice(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("cash", 20000)
	manual := ruleEntry("咖啡店", 1850)
	manual["category_id"] = 8
	f.create("/transactions", manual)
	b := wechatBill("零钱", "WXrule1", "WXrule2", "WXrule3")
	before := previewCSV(f, b)
	eq(t, csvRow(before, 0)["category_id"], 8)
	f.create("/rules", testCategoryRule("merchant", "exact", "咖啡店", 2, 3))
	f.request("POST", importPath, b, 409, "")
	b["category_overrides"] = object{"WXrule2": 3}
	after := previewCSV(f, b)
	eq(t, after["conflicts"], before["conflicts"])
	eq(t, csvRow(after, 0)["status"], "duplicate")
	eq(t, csvRow(after, 1)["category_id"], 3)
	eq(t, csvRow(after, 2)["category_id"], 2)
	eq(t, f.request("POST", importPath, b, 200, "")["imported"], 2)
	eq(t, rows(f.get("/accounts"))[0].(object)["balance_cents"], 14450)
	eq(t, previewCSV(f, b)["ready_count"], 0)
	f.create("/rules", testCategoryRule("description", "exact", "鲜果", 4, 10))
	ali := object{"default_account_id": 1, "csv_content": "交易创建时间,交易对方,商品说明,收/支,金额,交易状态,交易号\n2026-12-19,茶铺,鲜果,支出,12.34,交易成功,A2"}
	eq(t, csvRow(previewCSV(f, ali), 0)["category_id"], 4)
	eq(t, f.request("POST", importPath, ali, 200, "")["imported"], 1)
	sky := object{"default_account_id": 1, "csv_content": "occurred_on,type,amount_cents,remark,category_id\n2026-12-20,expense,780,咖啡店,\n2026-12-20,expense,790,咖啡店,1"}
	p := previewCSV(f, sky)
	eq(t, csvRow(p, 0)["category_id"], 2)
	eq(t, csvRow(p, 1)["category_id"], 1)
	eq(t, f.request("POST", importPath, sky, 200, "")["imported"], 2)
}

func TestRulesImportPreviewBoundToBook(t *testing.T) {
	allowParallel(t)
	s := setupBooks(t)
	_, a := s.createBook("family")
	_, b := s.createBook("work")
	for _, f := range []*fixture{s.fixture, a, b} {
		f.account("cash", 20000)
	}
	req := wechatBill("零钱", "book-preview")
	previewCSV(s.fixture, req)
	a.request("POST", importPath, req, 409, "")
	previewCSV(a, req)
	b.request("POST", importPath, req, 409, "")
	s.request("POST", importPath, req, 409, "")
	eq(t, a.request("POST", importPath, req, 200, "")["imported"], 1)
	eq(t, b.get("/transactions")["total"], 0)
}

func TestRulesBankConfirmationRechecksCategory(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("bank", 10000)
	req := bankRequestFor(bankCSVHead+"2026-12-12,支出,6.20,南岸公交,R-11", 9380)
	before := previewBank(f, req, "create")
	f.create("/rules", testCategoryRule("description", "contains", "公交", 2, 3))
	f.request("POST", "/bank/confirm", req, 409, "")
	after := previewBank(f, req, "create")
	eq(t, bankRow(after, 0)["status"], bankRow(before, 0)["status"])
	eq(t, bankRow(after, 0)["category_id"], 2)
	eq(t, f.request("POST", "/bank/confirm", req, 200, "")["imported"], 1)
	row := rows(f.get("/transactions"))[0].(object)
	eq(t, row["category_id"], 2)
	eq(t, row["amount_cents"], 620)
}

func TestRulesSkipSplitAndRejectChangedSelections(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("cash", 10000)
	expense := f.create("/transactions", ruleEntry("云集", 500))
	f.create("/rules", testCategoryRule("merchant", "exact", "云集", 3, 300))
	list := rows(f.get("/rules/preview"))
	eq(t, len(list), 1)
	splits := []object{{"category_id": 1, "amount_cents": 200}, {"category_id": 2, "amount_cents": 300}}
	f.request("PUT", "/transactions/1/splits", object{"base_updated_at": expense["updated_at"], "refund_versions": object{}, "items": splits}, 200, "")
	eq(t, len(rows(f.get("/rules/preview"))), 0)
	f.request("POST", "/rules/apply", ruleSelections(list), 409, "")
	eq(t, rows(f.get("/transactions/1/splits")), splits)
}

func TestRulesBackupTypeGuardAndRoundtrip(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("cash", 10000)
	empty := f.get("/backup/export")
	delete(empty["data"].(object), "category_rules")
	r := f.create("/rules", testCategoryRule("description", "contains", "茶", 8, 99))
	entry := ruleEntry("茶", 312)
	entry["use_category_rules"] = true
	f.create("/transactions", entry)
	snap := f.get("/backup/export")
	if strings.Contains(JSON(snap["data"].(object)["transaction_history"]), "use_category_rules") {
		t.Fatal("request flag leaked to archive")
	}
	f.request("POST", "/backup/restore", empty, 200, "")
	eq(t, len(rows(f.get("/rules"))), 0)
	f.request("POST", "/backup/restore", snap, 200, "")
	eq(t, rows(f.get("/rules"))[0], r)
	archived := snap["data"].(object)["category_rules"].([]any)[0].(object)
	archived["type"] = "income"
	f.request("POST", "/backup/restore", snap, 400, "")
	archived["type"], archived["pattern"] = "expense", "   "
	f.request("POST", "/backup/restore", snap, 400, "")
	eq(t, rows(f.get("/rules"))[0], r)
	eq(t, rows(f.get("/transactions"))[0].(object)["amount_cents"], 312)
}
