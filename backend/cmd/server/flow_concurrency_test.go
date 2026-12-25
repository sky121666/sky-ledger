package main

import (
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
)

type flowWrite struct {
	method, path string
	body         object
}

func raceFlowWrites(f *fixture, a, b flowWrite) (*httptest.ResponseRecorder, *httptest.ResponseRecorder) {
	var ready, done sync.WaitGroup
	ready.Add(2)
	var out [2]*httptest.ResponseRecorder
	for i, op := range [...]flowWrite{a, b} {
		req := httptest.NewRequest(op.method, "/api/v1"+op.path, strings.NewReader(JSON(op.body)))
		req.Header.Set("Authorization", "Bearer "+f.token)
		rec := httptest.NewRecorder()
		out[i] = rec
		done.Go(func() {
			ready.Done()
			ready.Wait()
			f.r.ServeHTTP(rec, req)
		})
	}
	done.Wait()
	return out[0], out[1]
}

func checkFlowBalance(f *fixture, balance, entries int) {
	f.t.Helper()
	eq(f.t, rows(f.get("/accounts"))[0].(object)["balance_cents"], balance)
	logs := f.get("/accounts/logs?account_id=1")
	eq(f.t, logs["total"], entries)
	eq(f.t, rows(logs)[0].(object)["balance_after_cents"], balance)
}

func TestFlowConcurrentImportConfirmation(t *testing.T) {
	allowParallel(t)
	for name, bill := range map[string]object{
		"wechat": wechatBill("零钱", "WX1"),
		// No external order ID to independently suppress a second insertion.
		"sky": {"csv_content": "occurred_on,type,amount_cents,account_id\n2026-12-18,expense,1850,1"},
	} {
		t.Run(name, func(t *testing.T) {
			f := setup(t)
			f.account("cash", 10000)
			eq(t, previewCSV(f, bill)["ready_count"], 1)
			if Str(bill["preview_token"]) == "" {
				t.Fatal("missing preview token")
			}
			confirm := flowWrite{"POST", importPath, bill}
			ok, stale := raceFlowWrites(f, confirm, confirm)
			if stale.Code == 200 {
				ok, stale = stale, ok
			}
			if ok.Code != 200 || stale.Code != 409 {
				t.Fatalf("confirmations: %d %s, %d %s", ok.Code, ok.Body, stale.Code, stale.Body)
			}
			eq(t, Decode(ok.Body.String())["imported"], 1)
			eq(t, f.get(batchPath)["total"], 1)
			eq(t, f.get("/transactions")["total"], 1)
			checkFlowBalance(f, 8150, 1)
		})
	}
}

func TestFlowImportBalancedSkyTokenReplay(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("cash", 10000)
	bill := object{"csv_content": "occurred_on,type,amount_cents,account_id\n2026-12-18,expense,1850,1\n2026-12-18,income,1850,1"}
	eq(t, previewCSV(f, bill)["ready_count"], 2)
	first := Str(bill["preview_token"])
	if first == "" {
		t.Fatal("missing preview token")
	}
	eq(t, f.request("POST", importPath, bill, 200, "")["imported"], 2)
	f.request("POST", importPath, bill, 409, "")
	eq(t, f.get(batchPath)["total"], 1)
	eq(t, f.get("/transactions")["total"], 2)
	checkFlowBalance(f, 10000, 2)

	eq(t, previewCSV(f, bill)["ready_count"], 2)
	if token := Str(bill["preview_token"]); token == "" || token == first {
		t.Fatal("expected a fresh token after the balanced import")
	}
	eq(t, f.request("POST", importPath, bill, 200, "")["imported"], 2)
	eq(t, f.get(batchPath)["total"], 2)
	eq(t, f.get("/transactions")["total"], 4)
	checkFlowBalance(f, 10000, 4)
}

func TestFlowConcurrentImportUndoAndEdit(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("cash", 10000)
	bill := wechatBill("零钱", "WX1")
	previewCSV(f, bill)
	result := f.request("POST", importPath, bill, 200, "")
	path := batchPath + "/" + JSON(result["batch_id"])
	before := f.get(path)
	eq(t, csvRow(before, 0)["can_undo"], true)
	token := Str(before["undo_token"])
	if token == "" {
		t.Fatal("missing undo token")
	}
	f.request("POST", path+"/undo", object{}, 409, "")
	confirm := object{"undo_token": token}
	original := rows(f.get("/transactions"))[0].(object)
	eq(t, csvRow(result, 0)["transaction_id"], original["id"])
	if Str(original["updated_at"]) == "" {
		t.Fatal("missing transaction version")
	}
	edit := tx("expense", 2400, "2026-12-18")
	edit["base_updated_at"] = original["updated_at"]
	undo, update := raceFlowWrites(f,
		flowWrite{"POST", path + "/undo", confirm},
		flowWrite{"PUT", "/transactions/" + JSON(original["id"]), edit},
	)
	t.Logf("undo %d, edit %d", undo.Code, update.Code)
	undone, remaining, balance, entries := 0, 1, 7600, 3
	switch {
	case update.Code == 200 && undo.Code == 409:
		if Decode(update.Body.String())["updated_at"] == original["updated_at"] {
			t.Fatal("successful edit did not advance transaction version")
		}
	case (update.Code == 404 || update.Code == 409) && undo.Code == 200:
		undone, remaining, balance, entries = 1, 0, 10000, 2
		res := Decode(undo.Body.String())
		eq(t, res["undone"], 1)
		eq(t, res["skipped"], 0)
	default:
		t.Fatalf("undo: %d %s, edit: %d %s", undo.Code, undo.Body, update.Code, update.Body)
	}
	// Recheck after contention ends: either winner invalidates the old selection.
	f.request("POST", path+"/undo", confirm, 409, "")
	detail := f.get(path)
	eq(t, detail["undone"], undone)
	eq(t, csvRow(detail, 0)["can_undo"], false)
	eq(t, csvRow(detail, 0)["can_restore"], undone == 1)
	checkFlowBalance(f, balance, entries)
	fresh := Str(detail["undo_token"])
	if fresh == "" || fresh == token {
		t.Fatal("expected a fresh undo token after the candidate set changed")
	}
	retry := f.request("POST", path+"/undo", object{"undo_token": fresh}, 200, "")
	eq(t, retry["undone"], 0)
	eq(t, retry["skipped"], 1)
	eq(t, f.get(path)["undone"], undone)
	txs := f.get("/transactions")
	eq(t, txs["total"], remaining)
	if remaining == 1 {
		saved := rows(txs)[0].(object)
		eq(t, saved["id"], original["id"])
		eq(t, saved["amount_cents"], edit["amount_cents"])
		eq(t, saved["remark"], edit["remark"])
		eq(t, saved["updated_at"], Decode(update.Body.String())["updated_at"])
	}
	checkFlowBalance(f, balance, entries)
}
