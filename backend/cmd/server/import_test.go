package main

import (
	"fmt"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
)

const importPath = "/transactions/import/csv"
const batchPath = "/transactions/import/batches"

func wechatBill(pay string, orders ...string) object {
	lines := []string{"交易时间,交易类型,交易对方,商品,收/支,金额(元),支付方式,当前状态,交易单号"}
	for _, order := range orders {
		lines = append(lines, "2026-12-18 09:00:00,商户消费,咖啡店,咖啡,支出,18.50,"+pay+",支付成功,"+order)
	}
	return object{"csv_content": strings.Join(lines, "\n"), "default_account_id": 1}
}

func csvRow(m object, i int) object { return m["preview_rows"].([]any)[i].(object) }
func previewCSV(f *fixture, req object) object {
	f.t.Helper()
	req["dry_run"] = true
	delete(req, "preview_token")
	p := f.request("POST", importPath, req, 200, "")
	req["dry_run"] = false
	req["preview_token"] = p["preview_token"]
	return p
}

func TestImportCardDisambiguation(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	for _, name := range []string{"工行", "招商银行", "招行信用卡"} {
		typ := "bank"
		if strings.Contains(name, "信用") {
			typ = "credit"
		}
		f.create("/accounts", object{"name": name, "type": typ, "note": "尾号4242", "initial_balance_cents": 10000})
	}
	b := wechatBill("招商银行储蓄卡(4242)", "WX1")
	p := previewCSV(f, b)
	eq(t, csvRow(p, 0)["account_id"], 2)
	eq(t, csvRow(p, 0)["account_match"], "auto")
	eq(t, p["account_breakdown"].([]any)[0].(object)["expense_cents"], 1850)
	eq(t, f.request("POST", importPath, b, 200, "")["imported"], 1)
	eq(t, rows(f.get("/accounts"))[0].(object)["balance_cents"], 10000)
	eq(t, rows(f.get("/accounts"))[1].(object)["balance_cents"], 8150)
	for _, pay := range []string{"建设银行储蓄卡(4242)", "储蓄卡（4242）", "工行信用卡(4242)", "招行储蓄卡(6789)", "招商银行储蓄卡 5678"} {
		b = wechatBill(pay, "WX2")
		p = previewCSV(f, b)
		eq(t, p["unresolved_count"], 1)
		eq(t, csvRow(p, 0)["status"], "account_required")
		f.request("POST", importPath, b, 409, "")
		delete(b, "preview_token")
		f.request("POST", importPath, b, 409, "")
	}
	b["account_overrides"] = object{"WX2": 1}
	f.request("POST", importPath, b, 409, "")
	p = previewCSV(f, b)
	eq(t, csvRow(p, 0)["account_match"], "manual")
	eq(t, f.request("POST", importPath, b, 200, "")["imported"], 1)
	eq(t, f.get("/transactions")["total"], 2)
}

func TestImportRecheckAndRestoreSkipped(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("cash", 10000)
	m := tx("expense", 1850, "2026-12-18")
	f.create("/transactions", m)
	b := wechatBill("零钱", "WX1", "WX2")
	p := previewCSV(f, b)
	eq(t, csvRow(p, 0)["status"], "duplicate")
	eq(t, csvRow(p, 1)["status"], "ready")
	b["force_row_keys"] = []string{"WX1"}
	f.request("POST", importPath, b, 409, "")
	p = previewCSV(f, b)
	eq(t, csvRow(p, 0)["status"], "ready")
	eq(t, csvRow(p, 1)["status"], "duplicate")
	eq(t, p["ready_count"], 1)
	eq(t, p["skipped"], 1)
	f.request("PUT", "/transactions/1", m, 200, "")
	f.request("POST", importPath, b, 409, "")
	eq(t, f.get("/transactions")["total"], 1)
	eq(t, f.get(batchPath)["total"], 0)
	previewCSV(f, b)
	res := f.request("POST", importPath, b, 200, "")
	eq(t, res["imported"], 1)
	path := fmt.Sprintf("%s/%v", batchPath, res["batch_id"])
	info := f.get(path)
	eq(t, csvRow(info, 1)["can_restore"], true)
	eq(t, csvRow(info, 0)["can_undo"], true)
	restore := object{"row_key": "WX2", "dry_run": true}
	rp := f.request("POST", path+"/restore", restore, 200, "")
	restore["dry_run"] = false
	f.request("POST", path+"/restore", restore, 409, "")
	restore["preview_token"] = rp["preview_token"]
	restored := f.request("POST", path+"/restore", restore, 200, "")
	eq(t, csvRow(restored, 0)["original_batch_id"], res["batch_id"])
	f.request("POST", path+"/restore", restore, 409, "")
	eq(t, csvRow(f.get(path), 1)["can_restore"], false)
	eq(t, rows(f.get("/accounts"))[0].(object)["balance_cents"], 4450)
}

func TestImportRestoreDeletedAndProtectLive(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("cash", 10000)
	req := wechatBill("零钱", "WX1", "WX1")
	p := previewCSV(f, req)
	eq(t, p["ready_count"], 1)
	eq(t, csvRow(p, 1)["status"], "existing")
	res := f.request("POST", importPath, req, 200, "")
	f.request("DELETE", "/transactions/1", nil, 200, "")
	req["force_row_keys"] = []string{"WX1"}
	eq(t, csvRow(previewCSV(f, req), 0)["status"], "recoverable")
	eq(t, f.request("POST", importPath, req, 200, "")["imported"], 0)
	req["restore_row_keys"] = []string{"WX1"}
	p = previewCSV(f, req)
	eq(t, csvRow(p, 0)["original_batch_id"], res["batch_id"])
	eq(t, p["ready_count"], 1)
	eq(t, f.request("POST", importPath, req, 200, "")["imported"], 1)
	f.request("POST", importPath, req, 409, "")
	eq(t, csvRow(previewCSV(f, req), 0)["status"], "existing")
	eq(t, f.request("POST", importPath, req, 200, "")["imported"], 0)
	eq(t, rows(f.get("/accounts"))[0].(object)["balance_cents"], 8150)
}

func TestImportUndoPartialAndLinkedRefund(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("cash", 10000)
	req := wechatBill("零钱", "EDIT", "LINK", "UNDO")
	req["csv_content"] = strings.Replace(strings.Replace(Str(req["csv_content"]), "18.50,零钱,支付成功,EDIT", "10.00,零钱,支付成功,EDIT", 1), "18.50,零钱,支付成功,LINK", "11.00,零钱,支付成功,LINK", 1)
	p := previewCSV(f, req)
	eq(t, p["ready_count"], 3)
	res := f.request("POST", importPath, req, 200, "")
	path := fmt.Sprintf("%s/%v", batchPath, res["batch_id"])
	edit := tx("expense", 1200, "2026-12-18")
	f.request("PUT", "/transactions/1", edit, 200, "")
	refund := tx("income", 300, "2026-12-20")
	refund["refund_of_id"] = 2
	f.create("/transactions", refund)
	info := f.get(path)
	eq(t, csvRow(info, 0)["can_undo"], false)
	eq(t, csvRow(info, 1)["can_undo"], false)
	eq(t, csvRow(info, 2)["can_undo"], true)
	un := f.request("POST", path+"/undo", importUndoBody(f, path), 200, "")
	eq(t, un["undone"], 1)
	eq(t, un["skipped"], 2)
	eq(t, len(un["errors"].([]any)), 2)
	eq(t, f.request("POST", path+"/undo", importUndoBody(f, path), 200, "")["undone"], 0)
	eq(t, csvRow(f.get(path), 2)["can_restore"], true)
	eq(t, f.get(path)["undone"], 1)
	eq(t, f.get("/transactions")["total"], 3)
	eq(t, rows(f.get("/transactions"))[0].(object)["refund_of_id"], 2)
	eq(t, rows(f.get("/accounts"))[0].(object)["balance_cents"], 8000)
}

func TestImportStandardRefundAndDebtUndo(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("bank", 10000)
	f.account("credit", 0)
	b := object{"csv_content": "occurred_on,type,amount_cents,account_id,to_account_id,tx_id,refund_of_tx_id\n2026-12-17,income,100,1,,2,1\n2026-12-16,expense,1000,1,,1,\n2026-12-18,expense,2000,2,,3,"}
	p := previewCSV(f, b)
	eq(t, p["ready_count"], 3)
	eq(t, csvRow(p, 0)["amount_cents"], 100)
	eq(t, f.get(batchPath)["total"], 0)
	res := f.request("POST", importPath, b, 200, "")
	f.request("POST", importPath, b, 409, "")
	path := fmt.Sprintf("%s/%v", batchPath, res["batch_id"])
	pay := tx("transfer", 2000, "2026-12-20")
	pay["to_account_id"] = 2
	f.create("/transactions", pay)
	info := f.get(path)
	eq(t, csvRow(info, 2)["can_undo"], false)
	un := f.request("POST", path+"/undo", importUndoBody(f, path), 200, "")
	eq(t, un["undone"], 2)
	eq(t, un["skipped"], 1)
	eq(t, f.get("/transactions")["total"], 2)
	eq(t, rows(f.get("/accounts"))[0].(object)["balance_cents"], 8000)
	eq(t, rows(f.get("/accounts"))[1].(object)["balance_cents"], 0)
}

func twoImportWriters(f *fixture, path string, body object) []int {
	codes := make(chan int, 2)
	start := make(chan struct{})
	for range 2 {
		go func() {
			r := httptest.NewRequest("POST", "/api/v1"+path, strings.NewReader(JSON(body)))
			r.Header.Set("Authorization", "Bearer "+f.token)
			w := httptest.NewRecorder()
			<-start
			f.r.ServeHTTP(w, r)
			codes <- w.Code
		}()
	}
	close(start)
	result := []int{<-codes, <-codes}
	slices.Sort(result)
	return result
}

func TestImportConcurrentSubmitUndoRestore(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("bank", 10000)
	b := wechatBill("零钱", "RACE")
	previewCSV(f, b)
	eq(t, twoImportWriters(f, importPath, b), []int{200, 409})
	eq(t, f.get(batchPath)["total"], 1)
	path := fmt.Sprintf("%s/%v", batchPath, rows(f.get(batchPath))[0].(object)["id"])
	eq(t, twoImportWriters(f, path+"/undo", importUndoBody(f, path)), []int{200, 409})
	eq(t, f.get(path)["undone"], 1)
	eq(t, rows(f.get("/accounts"))[0].(object)["balance_cents"], 10000)
	restore := object{"row_key": "RACE", "dry_run": true}
	rp := f.request("POST", path+"/restore", restore, 200, "")
	restore["dry_run"] = false
	restore["preview_token"] = rp["preview_token"]
	eq(t, twoImportWriters(f, path+"/restore", restore), []int{200, 409})
	eq(t, f.get(batchPath)["total"], 2)
	eq(t, f.get("/transactions")["total"], 1)
	eq(t, rows(f.get("/accounts"))[0].(object)["balance_cents"], 8150)
	eq(t, f.get("/accounts/logs")["total"], 3)
}

func TestImportEditedAndMergedOrderAliases(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("bank", 10000)
	req := wechatBill("零钱", "WX1", "WX2")
	previewCSV(f, req)
	res := f.request("POST", importPath, req, 200, "")
	latest := rows(f.get("/transactions"))
	dup, orig := latest[0].(object), latest[1].(object)
	eq(t, dup["id"], csvRow(res, 1)["transaction_id"])
	eq(t, dup["suspect_of_id"], orig["id"])
	f.request("POST", fmt.Sprintf("/transactions/%v/resolve-duplicate", dup["id"]), object{
		"action": "merge", "base_updated_at": dup["updated_at"], "original_updated_at": orig["updated_at"],
	}, 200, "")
	eq(t, f.get("/transactions")["total"], 1)
	b := tx("expense", 1950, "2026-12-18")
	b["external_source"] = "custom"
	b["external_ref"] = "edited"
	f.request("PUT", "/transactions/1", b, 200, "")
	req["restore_row_keys"] = []string{"WX1", "WX2"}
	req["force_row_keys"] = []string{"WX1", "WX2"}
	p := previewCSV(f, req)
	eq(t, csvRow(p, 0)["status"], "existing")
	eq(t, csvRow(p, 1)["status"], "existing")
	eq(t, f.request("POST", importPath, req, 200, "")["imported"], 0)
	eq(t, rows(f.get("/accounts"))[0].(object)["balance_cents"], 8050)
}

func TestImportRestoreAfterHighWaterIDDeleted(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("cash", 10000)
	req := wechatBill("零钱", "OLD")
	previewCSV(f, req)
	res := f.request("POST", importPath, req, 200, "")
	path := fmt.Sprintf("%s/%v", batchPath, res["batch_id"])
	f.request("DELETE", "/transactions/1", nil, 200, "")
	snap := f.get("/backup/export")
	restored := setup(t)
	restored.request("POST", "/backup/restore", snap, 200, "")
	other := restored.create("/transactions", tx("income", 100, "2026-12-01"))
	if objID(other) <= 1 {
		t.Fatal("reused historical transaction ID")
	}
	eq(t, csvRow(restored.get(path), 0)["can_restore"], true)
	eq(t, csvRow(previewCSV(restored, req), 0)["status"], "recoverable")
	eq(t, restored.request("POST", path+"/undo", importUndoBody(restored, path), 200, "")["undone"], 0)
	eq(t, rows(restored.get("/accounts"))[0].(object)["balance_cents"], 10100)
}

func TestImportMissingOrderNeverConsumesManualEntry(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("cash", 10000)
	f.create("/transactions", tx("expense", 1850, "2026-12-18"))
	for _, b := range []object{
		wechatBill("零钱", "", "/", "--"),
		{"csv_content": "交易时间,交易分类,交易对方,商品说明,收/支,金额,收/付款方式,交易状态,交易订单号\n2026-12-18,餐饮,咖啡店,咖啡,支出,18.50,余额,交易成功,/", "default_account_id": 1},
	} {
		for range 2 {
			p := previewCSV(f, b)
			eq(t, p["ready_count"], 0)
			eq(t, p["duplicated"], 0)
			for _, raw := range p["preview_rows"].([]any) {
				r := raw.(object)
				eq(t, r["status"], "invalid")
				if !strings.Contains(Str(r["reason"]), "无法防重") {
					t.Fatalf("unhelpful reason %v", r["reason"])
				}
			}
			eq(t, f.request("POST", importPath, b, 200, "")["imported"], 0)
		}
	}
	eq(t, f.get("/backup/export")["data"].(object)["requests"], []any{})
	eq(t, csvRow(previewCSV(f, wechatBill("零钱", "VALID")), 0)["status"], "duplicate")
	eq(t, rows(f.get("/accounts"))[0].(object)["balance_cents"], 8150)
}

func TestImportSplitBankAndTailEvidence(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.create("/accounts", object{"name": "招行", "type": "bank", "initial_balance_cents": 10000})
	f.create("/accounts", object{"name": "银行卡", "type": "bank", "note": "尾号4242", "initial_balance_cents": 10000})
	req := wechatBill("招商银行储蓄卡 4242", "WX1")
	eq(t, csvRow(previewCSV(f, req), 0)["status"], "account_required")
	req["account_overrides"] = object{"WX1": 2}
	eq(t, csvRow(previewCSV(f, req), 0)["status"], "ready")
	f.request("PUT", "/accounts/2", object{"is_archived": true}, 200, "")
	f.request("POST", importPath, req, 409, "")
	eq(t, f.get(batchPath)["total"], 0)
	eq(t, f.get("/transactions")["total"], 0)
}

func TestImportLegacyOrderKeysAndReusedTransactionID(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("cash", 10000)
	unrelated := f.create("/transactions", tx("income", 100, "2026-12-01"))
	backup := f.get("/backup/export")
	backup["data"].(object)["requests"] = []any{
		object{"id": 1, "key": "bill:wx:OLD", "response": JSON(object{"id": unrelated["id"], "external_source": "wechat", "external_ref": "OLD", "created_at": unrelated["created_at"]})},
		object{"id": 2, "key": "bill:wx:SKIP", "response": `{"dedup":"manual"}`},
	}
	f.request("POST", "/backup/restore", backup, 200, "")
	req := wechatBill("零钱", "OLD", "SKIP")
	p := previewCSV(f, req)
	for i := range 2 {
		eq(t, csvRow(p, i)["status"], "recoverable")
	}
	req["restore_row_keys"] = []string{"OLD", "SKIP"}
	eq(t, previewCSV(f, req)["ready_count"], 2)
	eq(t, f.request("POST", importPath, req, 200, "")["imported"], 2)
	eq(t, rows(f.get("/accounts"))[0].(object)["balance_cents"], 6400)
}

func TestImportRecoveryMakesManualCandidateAvailableInSameBatch(t *testing.T) {
	allowParallel(t)
	for _, idx := range []int{0, 1} {
		t.Run(fmt.Sprintf("restored_row=%d", idx), func(t *testing.T) {
			f := setup(t)
			f.account("bank", 10000)
			f.create("/transactions", tx("expense", 1850, "2026-12-18"))
			req := wechatBill("零钱", "SKIP1")
			eq(t, f.request("POST", importPath, req, 200, "")["duplicated"], 1)
			orders := []string{"NEW", "NEW"}
			orders[idx] = "SKIP1"
			req = wechatBill("零钱", orders...)
			req["restore_row_keys"] = []string{"SKIP1"}
			p := previewCSV(f, req)
			eq(t, csvRow(p, 1-idx)["status"], "duplicate")
			eq(t, csvRow(p, idx)["status"], "ready")
			eq(t, f.request("POST", importPath, req, 200, "")["imported"], 1)
			eq(t, rows(f.get("/accounts"))[0].(object)["balance_cents"], 6300)
		})
	}
}

func TestImportInvalidSkyTypeNormalizedOnEveryExit(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("cash", 10000)
	req := object{"csv_content": "occurred_on,type,amount_cents,account_id,tx_id,refund_of_tx_id\n2026-12-01,expense,100,1,1,\n2026-12-01,bad,100,1,1,\n2026-12-01,??? ,100,1,2,missing\n2026-12-01,other,100,1,3,"}
	p := previewCSV(f, req)
	eq(t, p["ready_count"], 1)
	eq(t, p["skipped"], 3)
	res := f.request("POST", importPath, req, 200, "")
	for _, m := range []object{p, res, f.get(fmt.Sprintf("%s/%v", batchPath, res["batch_id"]))} {
		for i := 1; i < 4; i++ {
			eq(t, csvRow(m, i)["status"], "invalid")
			eq(t, csvRow(m, i)["type"], "")
		}
	}
}

func importUndoBody(f *fixture, path string) object {
	f.t.Helper()
	return object{"undo_token": f.get(path)["undo_token"]}
}

func TestImportUndoRechecksBatchAfterBackupReplacement(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("bank", 10000)
	req := wechatBill("零钱", "FIRST")
	previewCSV(f, req)
	res := f.request("POST", importPath, req, 200, "")
	path := fmt.Sprintf("%s/%v", batchPath, res["batch_id"])
	snapshot := f.get("/backup/export")
	replacement := setup(t)
	replacement.account("bank", 10000)
	other := wechatBill("零钱", "SECOND")
	previewCSV(replacement, other)
	eq(t, replacement.request("POST", importPath, other, 200, "")["batch_id"], res["batch_id"])
	stale := importUndoBody(replacement, path)
	replacement.request("POST", "/backup/restore", snapshot, 200, "")
	replacement.request("POST", path+"/undo", object{}, 409, "")
	replacement.request("POST", path+"/undo", stale, 409, "")
	eq(t, replacement.get("/transactions")["total"], 1)
	eq(t, rows(replacement.get("/accounts"))[0].(object)["balance_cents"], 8150)
	current := importUndoBody(replacement, path)
	eq(t, replacement.request("POST", path+"/undo", current, 200, "")["undone"], 1)
	replacement.request("POST", path+"/undo", current, 409, "")
}

func TestImportUndoNetDebtAndRecheckGroups(t *testing.T) {
	allowParallel(t)
	for _, extra := range []bool{false, true} {
		t.Run(fmt.Sprintf("unrelated_paid_card=%t", extra), func(t *testing.T) {
			f := setup(t)
			f.account("credit", 0)
			b := object{"csv_content": "occurred_on,type,amount_cents,account_id,remark\n2026-12-01,expense,1850,1,咖啡\n2026-12-01,income,1850,1,还款\n2026-12-01,expense,1850,1,咖啡"}
			if extra {
				f.account("credit", 0)
				b["csv_content"] = Str(b["csv_content"]) + "\n2026-12-02,expense,5000,2,演出"
			}
			previewCSV(f, b)
			res := f.request("POST", importPath, b, 200, "")
			if extra {
				pay := tx("income", 5000, "2026-12-03")
				pay["account_id"] = 2
				f.create("/transactions", pay)
			}
			path := fmt.Sprintf("%s/%v", batchPath, res["batch_id"])
			info := f.get(path)
			for i := range 3 {
				eq(t, csvRow(info, i)["can_undo"], true)
			}
			un := f.request("POST", path+"/undo", object{"undo_token": info["undo_token"]}, 200, "")
			eq(t, un["undone"], 3)
			if extra {
				eq(t, un["skipped"], 1)
			} else {
				eq(t, un["skipped"], 0)
			}
			eq(t, rows(f.get("/accounts"))[0].(object)["balance_cents"], 0)
		})
	}
}
