package main

import (
	"encoding/json"
	"fmt"
	"testing"
)

func submitBackupBill(t *testing.T, f *fixture, req object) string {
	t.Helper()
	p := previewCSV(f, req)
	eq(t, p["ready_count"], 1)
	result := f.request("POST", importPath, req, 200, "")
	eq(t, result["imported"], 1)
	return fmt.Sprintf("%s/%v", batchPath, result["batch_id"])
}

func TestImportBatchBackupRoundTripAndUndo(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("cash", 10000)
	req := wechatBill("零钱", "WX1", "WX1")
	req["csv_content"] = Str(req["csv_content"]) + "\n无效日期,消费,店铺,coffee,支出,18.50,零钱,支付成功,WX2\n2026-12-19,转账,自己,充值,其他,10.00,零钱,支付成功,WX3"
	path := submitBackupBill(t, f, req)
	snap := f.get("/backup/export")
	f.request("POST", "/backup/clear-data", object{}, 200, "")
	eq(t, f.get(batchPath)["total"], 0)
	result := f.request("POST", "/backup/restore", snap, 200, "")
	eq(t, result["counts"].(object)["import_batches"], 1)
	eq(t, f.get("/backup/export")["data"], snap["data"])
	detail := f.get(path)
	eq(t, detail["source"], "wechat")
	eq(t, detail["duplicated"], 1)
	eq(t, detail["skipped"], 3)
	for i, status := range []string{"imported", "existing", "invalid", "skipped"} {
		eq(t, csvRow(detail, i)["status"], status)
	}
	eq(t, csvRow(detail, 0)["can_undo"], true)
	eq(t, rows(f.get("/accounts"))[0].(object)["balance_cents"], 8150)
	eq(t, f.request("POST", path+"/undo", object{"undo_token": detail["undo_token"]}, 200, "")["undone"], 1)
	eq(t, rows(f.get("/accounts"))[0].(object)["balance_cents"], 10000)
	// Historical IDs need not refer to a live transaction after undo.
	f.request("POST", "/backup/restore", f.get("/backup/export"), 200, "")
	detail = f.get(path)
	eq(t, detail["undone"], 1)
	eq(t, csvRow(detail, 0)["can_undo"], false)
	eq(t, csvRow(detail, 0)["can_restore"], true)
	eq(t, f.request("POST", path+"/undo", object{"undo_token": detail["undo_token"]}, 200, "")["undone"], 0)
}

func TestImportBatchBackupReplacement(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	old := f.get("/backup/export")
	delete(old["data"].(object), "import_batches")
	history := f.get("/backup/export")
	eq(t, history["data"].(object)["import_batches"], []any{})
	f.account("cash", 10000)
	path := submitBackupBill(t, f, wechatBill("零钱", "WX1"))
	current := f.get("/backup/export")
	// Retain the real batch but remove all unrelated data to isolate its guard.
	history["data"].(object)["import_batches"] = current["data"].(object)["import_batches"]
	f.request("POST", "/backup/restore", history, 200, "")
	eq(t, csvRow(f.get(path), 0)["can_undo"], false)
	f.request("POST", "/backup/seed-demo", object{}, 409, "")
	f.request("POST", "/backup/restore", current, 200, "")
	submitBackupBill(t, f, object{"csv_content": "occurred_on,type,amount_cents,account_id\n2026-12-19,income,100,1"})
	eq(t, f.get(batchPath)["total"], 2)
	f.request("POST", "/backup/restore", f.get("/backup/export"), 200, "")
	f.request("POST", "/backup/restore", current, 200, "")
	eq(t, f.get("/backup/export")["data"], current["data"])
	f.request("POST", "/backup/restore", old, 200, "")
	eq(t, f.get(batchPath)["total"], 0)
	eq(t, f.get("/backup/export")["data"].(object)["import_batches"], []any{})
}

func TestImportBatchBackupRejectsMalformedAndRollsBack(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("bank", 10000)
	submitBackupBill(t, f, wechatBill("零钱", "WX1", "WX1"))
	snap := f.get("/backup/export")
	data := snap["data"].(object)
	valid := data["import_batches"].([]any)[0].(object)
	f.account("cash", 555)
	before := f.get("/backup/export")["data"]
	reject := func(patch object) {
		t.Helper()
		item := Decode(JSON(valid))
		for k, value := range patch {
			item[k] = value
		}
		data["import_batches"] = []any{item}
		f.request("POST", "/backup/restore", snap, 400, "")
		eq(t, f.get("/backup/export")["data"], before)
	}
	for _, bad := range []object{
		{"id": 0}, {"source": "other"}, {"created_at": "yesterday"},
		{"imported": -1}, {"skipped": nil}, {"duplicated": 2}, {"undone": 2},
		{"imported": 0}, {"skipped": 2}, {"duplicated": 0}, {"undone": 1},
		{"details": "bad"}, {"details": "null"}, {"details": "{}"}, {"details": "[42]"}, {"details": "[{}]"},
	} {
		reject(bad)
	}
	for _, bad := range []object{
		{"line_no": 0}, {"row_key": ""}, {"status": "ready"}, {"status": "unknown"},
		{"line_no": 3}, {"row_key": "row:3"},
		{"transaction_id": nil}, {"transaction_id": -1}, {"account_id": 0}, {"amount_cents": 0},
		{"amount_cents": 18.5}, {"type": "food"}, {"occurred_on": "yesterday"},
		{"fingerprint": ""}, {"undone": true}, {"category_id": -1}, {"original_batch_id": -1},
	} {
		var lines []object
		if err := json.Unmarshal([]byte(Str(valid["details"])), &lines); err != nil {
			t.Fatal(err)
		}
		for k, value := range bad {
			lines[0][k] = value
		}
		reject(object{"details": JSON(lines)})
	}
	var sameID []object
	if err := json.Unmarshal([]byte(Str(valid["details"])), &sameID); err != nil {
		t.Fatal(err)
	}
	sameID[1] = Decode(JSON(sameID[0]))
	sameID[1]["line_no"], sameID[1]["row_key"] = 3, "WX2"
	reject(object{"imported": 2, "skipped": 0, "duplicated": 0, "details": JSON(sameID)})
	data["import_batches"] = nil
	f.request("POST", "/backup/restore", snap, 400, "")
	eq(t, f.get("/backup/export")["data"], before)
}
