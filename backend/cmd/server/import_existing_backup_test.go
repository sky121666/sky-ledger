package main

import (
	"bytes"
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
)

const skyOrderHeader = "occurred_on,type,amount_cents,account_id,external_source,external_ref\n"
const skyFirstOrder = "2026-12-18,expense,100,1,shop,A"

func csvBackupRequest(f *fixture, method, path string, body []byte) []byte {
	f.t.Helper()
	r := httptest.NewRequest(method, "/api/v1/backup/"+path, bytes.NewReader(body))
	r.Header.Set("Authorization", "Bearer "+f.token)
	r.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	f.r.ServeHTTP(w, r)
	if w.Code != 200 {
		f.t.Fatalf("backup/%s returned %d: %s", path, w.Code, w.Body)
	}
	return w.Body.Bytes()
}

func skyBackupLines(t *testing.T, archive object) (object, []object) {
	t.Helper()
	batch := archive["data"].(object)["import_batches"].([]any)[0].(object)
	var lines []object
	decoder := json.NewDecoder(strings.NewReader(Str(batch["details"])))
	decoder.UseNumber()
	if err := decoder.Decode(&lines); err != nil {
		t.Fatal(err)
	}
	return batch, lines
}

func TestSkyExistingBackupRoundTrip(t *testing.T) {
	allowParallel(t)
	for _, sample := range []struct {
		name, second, status string
		duplicates           int
	}{
		{"valid", skyFirstOrder, "existing", 1},
		{"missing_date", ",expense,100,1,shop,A", "existing", 1},
		{"missing_amount", "2026-12-18,expense,,1,shop,A", "existing", 1},
		{"missing_both", ",expense,,1,shop,A", "existing", 1},
		{"missing_account", ",expense,,,shop,A", "existing", 1},
		{"blank_date", "  ,expense,100,1,shop,A", "existing", 1},
		{"explicit_zero", "2026-12-18,expense,0,1,shop,A", "existing", 1},
		{"new_zero", "2026-12-18,expense,0,1,shop,B", "invalid", 0},
		{"new_missing", "2026-12-18,expense,,1,shop,B", "invalid", 0},
		{"negative", "2026-12-18,expense,-1,1,shop,A", "invalid", 0},
		{"conflict", "2026-12-18,expense,101,1,shop,A", "invalid", 0},
	} {
		t.Run(sample.name, func(t *testing.T) {
			f := setup(t)
			f.account("bank", 10000)
			input := object{"csv_content": skyOrderHeader + skyFirstOrder + "\n" + sample.second}
			preview := previewCSV(f, input)
			eq(t, f.get("/transactions")["total"], 0)
			receipt := f.request("POST", importPath, input, 200, "")
			eq(t, receipt["imported"], 1)
			eq(t, receipt["skipped"], 1)
			eq(t, receipt["duplicated"], sample.duplicates)
			raw := csvBackupRequest(f, "GET", "export", nil)
			snapshot := Decode(string(raw))
			_, lines := skyBackupLines(t, snapshot)
			eq(t, lines[1]["status"], sample.status)
			_, hasID := lines[1]["transaction_id"]
			eq(t, hasID, false)
			csvBackupRequest(f, "POST", "restore", raw)
			eq(t, f.get("/backup/export")["data"], snapshot["data"])
			eq(t, f.get(batchPath)["total"], 1)
			eq(t, f.get("/transactions")["total"], 1)
			checkFlowBalance(f, 9900, 1)
			for _, row := range []object{csvRow(preview, 1), csvRow(receipt, 1), lines[1]} {
				eq(t, row["status"], sample.status)
				if sample.status == "existing" {
					eq(t, row["occurred_on"], "2026-12-18")
					eq(t, row["amount_cents"], 100)
				}
			}
		})
	}
}

func TestSkyExistingBackupLegacy(t *testing.T) {
	allowParallel(t)
	for _, sample := range []struct {
		name, date string
		cents      int
		prior      bool
	}{
		{"missing_date", "", 100, false},
		{"missing_amount", "2026-12-18", 0, false},
		{"missing_both", "", 0, false},
		{"prior_transaction", "", 0, true},
	} {
		t.Run(sample.name, func(t *testing.T) {
			f := setup(t)
			f.account("bank", 10000)
			csv := skyOrderHeader + skyFirstOrder
			if sample.prior {
				input := tx("expense", 100, "2026-12-18")
				input["external_source"], input["external_ref"] = "shop", "A"
				f.create("/transactions", input)
			} else {
				csv += "\n" + skyFirstOrder
			}
			req := object{"csv_content": csv}
			previewCSV(f, req)
			result := f.request("POST", importPath, req, 200, "")
			archive := f.get("/backup/export")
			batch, lines := skyBackupLines(t, archive)
			last := len(lines) - 1
			dup := lines[last]
			eq(t, dup["status"], "existing")
			_, hasID := dup["transaction_id"]
			eq(t, hasID, sample.prior)
			dup["occurred_on"], dup["amount_cents"] = sample.date, sample.cents
			batch["details"] = JSON(lines)
			f.request("POST", "/backup/clear-data", object{}, 200, "")
			f.request("POST", "/backup/restore", archive, 200, "")
			detail := f.get(batchPath + "/" + JSON(result["batch_id"]))
			eq(t, csvRow(detail, last)["can_restore"], false)
			eq(t, csvRow(detail, last)["can_undo"], false)
			dup["occurred_on"], dup["amount_cents"] = "2026-12-18", 100
			again := f.get("/backup/export")
			_, repaired := skyBackupLines(t, again)
			eq(t, repaired, lines)
			f.request("POST", "/backup/restore", again, 200, "")
			eq(t, f.get("/backup/export")["data"], again["data"])
			checkFlowBalance(f, 9900, 1)
		})
	}
}

func TestSkyExistingBackupLegacyEditedTransaction(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("bank", 10000)
	input := tx("expense", 100, "2026-12-18")
	input["external_source"], input["external_ref"] = "shop", "A"
	original := f.create("/transactions", input)
	req := object{"csv_content": skyOrderHeader + strings.Repeat(skyFirstOrder+"\n", 3)}
	previewCSV(f, req)
	eq(t, f.request("POST", importPath, req, 200, "")["duplicated"], 3)
	f.request("PUT", "/transactions/"+JSON(original["id"]), tx("expense", 250, "2026-12-19"), 200, "")

	archive := f.get("/backup/export")
	batch, lines := skyBackupLines(t, archive)
	for _, line := range lines {
		eq(t, line["transaction_id"], original["id"])
	}
	lines[0]["occurred_on"] = ""
	lines[1]["amount_cents"] = 0
	lines[2]["occurred_on"], lines[2]["amount_cents"] = "", 0
	batch["details"] = JSON(lines)
	f.request("POST", "/backup/restore", archive, 200, "")
	restored, _ := skyBackupLines(t, f.get("/backup/export"))
	eq(t, restored["details"], batch["details"])
	checkFlowBalance(f, 9750, 3)
}

func TestSkyExistingBackupLegacyDeletedTransaction(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("bank", 10000)
	input := tx("expense", 100, "2026-12-18")
	input["external_source"], input["external_ref"] = "shop", "A"
	original := f.create("/transactions", input)
	req := object{"csv_content": skyOrderHeader + ",expense,,1,shop,A"}
	eq(t, csvRow(previewCSV(f, req), 0)["status"], "existing")
	result := f.request("POST", importPath, req, 200, "")
	eq(t, result["duplicated"], 1)
	f.request("DELETE", "/transactions/"+JSON(original["id"]), nil, 200, "")
	archive := f.get("/backup/export")
	batch, lines := skyBackupLines(t, archive)
	eq(t, lines[0]["transaction_id"], original["id"])
	lines[0]["occurred_on"], lines[0]["amount_cents"] = "", 0
	batch["details"] = JSON(lines)

	// A matching deletion in the outgoing book cannot vouch for a dangling ID.
	missing := Decode(JSON(archive))
	missing["data"].(object)["transaction_history"] = []any{}
	missing["data"].(object)["account_logs"] = []any{}
	before := f.get("/backup/export")["data"]
	f.request("POST", "/backup/restore", missing, 400, "")
	eq(t, f.get("/backup/export")["data"], before)
	bogus := Decode(JSON(archive))
	wrong, refs := skyBackupLines(t, bogus)
	refs[0]["transaction_id"] = 999
	wrong["details"] = JSON(refs)
	f.request("POST", "/backup/restore", bogus, 400, "")
	eq(t, f.get("/backup/export")["data"], before)

	f.request("POST", "/backup/clear-data", object{}, 200, "")
	historyOnly := Decode(JSON(archive))
	historyOnly["data"].(object)["account_logs"] = []any{}
	f.request("POST", "/backup/restore", historyOnly, 200, "")
	eq(t, f.get("/backup/export")["data"], historyOnly["data"])
	f.request("POST", "/backup/restore", archive, 200, "")
	eq(t, f.get("/backup/export")["data"], archive["data"])
	dup := csvRow(f.get(batchPath+"/"+JSON(result["batch_id"])), 0)
	eq(t, dup["can_restore"], false)
	eq(t, dup["can_undo"], false)
	eq(t, f.get("/transactions")["total"], 0)
	checkFlowBalance(f, 10000, 2)

	// Purging the trash leaves the original posting and its reversal.
	f.request("POST", "/transactions/"+JSON(original["id"])+"/purge", historyBody(t, f.get(trashPath), 0, "purge"), 200, "")
	purged := f.get("/backup/export")
	eq(t, purged["data"].(object)["transaction_history"], []any{})
	logs := purged["data"].(object)["account_logs"].([]any)
	eq(t, logs[0].(object)["transaction_id"], original["id"])
	eq(t, logs[1].(object)["transaction_id"], original["id"])
	eq(t, logs[1].(object)["type"], "reversal")
	for _, patch := range []object{{"type": "income"}, {"transaction_id": 999}, {"occurred_on": "2026-12-19"}} {
		broken := Decode(JSON(purged))
		reversal := broken["data"].(object)["account_logs"].([]any)[1].(object)
		for key, value := range patch {
			reversal[key] = value
		}
		f.request("POST", "/backup/restore", broken, 400, "")
		eq(t, f.get("/backup/export")["data"], purged["data"])
	}
	f.request("POST", "/backup/clear-data", object{}, 200, "")
	f.request("POST", "/backup/restore", purged, 200, "")
	eq(t, f.get("/backup/export")["data"], purged["data"])
	checkFlowBalance(f, 10000, 2)
}

func TestSkyExistingNegativeDefaultAccount(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("bank", 10000)
	req := object{"csv_content": skyOrderHeader + skyFirstOrder + "\n,expense,,,shop,A", "default_account_id": -1}
	before := f.get("/backup/export")["data"]
	for _, dry := range []bool{true, false} {
		req["dry_run"] = dry
		f.request("POST", importPath, req, 400, "")
		eq(t, f.get("/backup/export")["data"], before)
	}
}

func TestSkyExistingBackupLegacyAmbiguous(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("bank", 10000)
	req := object{"csv_content": skyOrderHeader + skyFirstOrder + "\n2026-12-18,expense,250,1,shop,B\n" + skyFirstOrder}
	previewCSV(f, req)
	eq(t, f.request("POST", importPath, req, 200, "")["imported"], 2)
	archive := f.get("/backup/export")
	batch, lines := skyBackupLines(t, archive)
	lines[2]["amount_cents"] = 0
	batch["details"] = JSON(lines)
	f.request("POST", "/backup/restore", archive, 200, "")
	// No order IDs in the old details. Don't choose between 100 and 250.
	eq(t, f.get("/backup/export")["data"], archive["data"])
	dup := csvRow(f.get(batchPath+"/1"), 2)
	eq(t, dup["can_restore"], false)
	eq(t, dup["can_undo"], false)
	checkFlowBalance(f, 9650, 2)
}

func TestSkyExistingBackupRejectsCorruptRows(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("bank", 10000)
	submitBackupBill(t, f, object{"csv_content": skyOrderHeader + skyFirstOrder + "\n" + skyFirstOrder})
	archive := f.get("/backup/export")
	f.account("cash", 100)
	before := f.get("/backup/export")["data"]
	for _, sample := range []struct {
		name  string
		index int
		patch object
	}{
		{"imported_date", 0, object{"occurred_on": ""}},
		{"imported_amount", 0, object{"amount_cents": 0}},
		{"invalid_date", 1, object{"occurred_on": "2026-02-29"}},
		{"negative_amount", 1, object{"amount_cents": -1}},
		{"null_amount", 1, object{"amount_cents": nil}},
		{"null_date", 1, object{"occurred_on": nil}},
		{"null_id", 1, object{"amount_cents": 0, "transaction_id": nil}},
		{"conflicting_amount", 1, object{"occurred_on": "", "amount_cents": 101}},
		{"unknown_transaction", 1, object{"occurred_on": "", "transaction_id": 999}},
		{"bad_type", 1, object{"amount_cents": 0, "type": "food"}},
		{"bad_status", 1, object{"amount_cents": 0, "status": "duplicate"}},
		{"bad_account", 1, object{"amount_cents": 0, "account_id": -1}},
		{"undone", 1, object{"amount_cents": 0, "undone": true}},
		{"counts", 1, object{"amount_cents": 0}},
	} {
		t.Run(sample.name, func(t *testing.T) {
			snap := Decode(JSON(archive))
			batch, lines := skyBackupLines(t, snap)
			for key, value := range sample.patch {
				lines[sample.index][key] = value
			}
			if sample.name == "counts" {
				batch["duplicated"] = 0
			}
			batch["details"] = JSON(lines)
			f.request("POST", "/backup/restore", snap, 400, "")
			eq(t, f.get("/backup/export")["data"], before)
		})
	}
}

func TestSkyExistingBackupRejectsPlatformGaps(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("cash", 10000)
	submitBackupBill(t, f, wechatBill("零钱", "WX1", "WX1"))
	archive := f.get("/backup/export")
	batch, lines := skyBackupLines(t, archive)
	eq(t, lines[1]["status"], "existing")
	lines[1]["occurred_on"], lines[1]["amount_cents"] = "", 0
	batch["details"] = JSON(lines)
	f.request("POST", "/backup/restore", archive, 400, "")
	checkFlowBalance(f, 8150, 1)
}
