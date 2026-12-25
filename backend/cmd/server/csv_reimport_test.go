package main

import (
	"encoding/csv"
	"fmt"
	"net/http/httptest"
	"strings"
	"testing"
)

func skyExport(f *fixture, query string) string {
	f.t.Helper()
	r := httptest.NewRequest("GET", "/api/v1/transactions/export/csv"+query, nil)
	r.Header.Set("Authorization", "Bearer "+f.token)
	w := httptest.NewRecorder()
	f.r.ServeHTTP(w, r)
	eq(f.t, w.Code, 200)
	return w.Body.String()
}

func skyLegacy(t *testing.T, data string) string {
	t.Helper()
	records, err := csv.NewReader(strings.NewReader(data)).ReadAll()
	if err != nil {
		t.Fatal(err)
	}
	for i, k := range records[0] {
		if k == "sky_origin" {
			for j, r := range records {
				records[j] = append(r[:i], r[i+1:]...)
			}
			break
		}
	}
	var out strings.Builder
	if err := csv.NewWriter(&out).WriteAll(records); err != nil {
		t.Fatal(err)
	}
	return out.String()
}

func TestSkyCSVSelfExport36(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("bank", 100000)
	f.account("cash", 0)
	expense := tx("expense", 2000, "2026-12-01")
	expense["category_id"], expense["tags"] = 1, []string{"午餐", "A,B"}
	expense["client_key"], expense["remark"] = "local-key-not-for-export", "凭证,备注\r\n第二行"
	f.create("/transactions", expense)
	refund := tx("income", 300, "2026-12-02")
	refund["refund_of_id"] = 1
	for _, excluded := range []bool{false, true} {
		refund["exclude_from_stats"] = excluded
		f.create("/transactions", refund)
	}
	transfer := tx("transfer", 100, "2026-12-03")
	transfer["to_account_id"] = 2
	f.create("/transactions", transfer)
	for i := range 32 {
		in := tx([]string{"income", "expense"}[i%2], 99, "2026-12-04")
		in["remark"] = fmt.Sprintf("同日同额 %d", i/4)
		f.create("/transactions", in)
	}
	data := skyExport(f, "")
	eq(t, strings.Contains(data, "local-key-not-for-export"), false)
	eq(t, data, skyExport(f, ""))
	req := object{"csv_content": data, "default_account_id": 1}
	before := f.get("/backup/export")["data"].(object)
	p := previewCSV(f, req)
	t.Logf("36 rows, ready=%v duplicated=%v errors=%v", p["ready_count"], p["duplicated"], p["errors"])
	eq(t, p["ready_count"], 0)
	eq(t, p["duplicated"], 36)
	eq(t, p["conflicts"], []any{})
	eq(t, previewCSV(f, req), p)
	eq(t, f.get("/backup/export")["data"], before)
	req["force_row_keys"] = []string{"row:2"}
	previewCSV(f, req)
	res := f.request("POST", importPath, req, 200, "")
	eq(t, res["imported"], 0)
	eq(t, res["skipped"], 36)
	for i := range 36 {
		for _, m := range []object{p, res} {
			eq(t, csvRow(m, i)["status"], "existing")
			eq(t, csvRow(m, i)["transaction_id"], 36-i)
		}
	}
	f.request("POST", importPath, req, 409, "")
	snapshot := f.get("/backup/export")
	after := snapshot["data"].(object)
	for _, table := range []string{"transactions", "account_logs", "accounts", "transaction_history", "requests"} {
		eq(t, after[table], before[table])
	}
	f.request("POST", "/backup/restore", snapshot, 200, "")
	eq(t, f.get("/backup/export")["data"], after)
	delete(req, "force_row_keys")
	restored := previewCSV(f, req)
	eq(t, restored["ready_count"], 0)
	eq(t, restored["duplicated"], 36)
	eq(t, len(restored["conflicts"].([]any)), 36)
}

func TestSkyCSVBookCollision(t *testing.T) {
	allowParallel(t)
	s := setupBooks(t)
	_, second := s.createBook("family")
	for _, f := range []*fixture{s.fixture, second} {
		f.account("bank", 3000)
		f.create("/transactions", tx("income", 75, "2026-12-01"))
	}
	first := tx("expense", 100, "2026-12-01")
	first["remark"] = "午餐"
	s.create("/transactions", first)
	first["remark"] = "晚餐"
	second.create("/transactions", first)
	req := object{"csv_content": skyExport(s.fixture, "")}
	p := previewCSV(second, req)
	eq(t, csvRow(p, 0)["status"], "ready")
	eq(t, csvRow(p, 1)["status"], "duplicate")
	eq(t, p["conflicts"].([]any)[0].(object)["existing_id"], 1)
	res := second.request("POST", importPath, req, 200, "")
	eq(t, res["imported"], 1)
	eq(t, res["duplicated"], 1)
	eq(t, previewCSV(second, req)["ready_count"], 0)
	eq(t, second.get("/transactions")["total"], 3)
	eq(t, s.get("/transactions")["total"], 2)
	path := batchPath + "/" + JSON(res["batch_id"])
	archive := second.get("/backup/export")
	second.request("POST", "/backup/restore", archive, 200, "")
	eq(t, second.get("/backup/export")["data"], archive["data"])
	eq(t, second.request("POST", path+"/undo", importUndoBody(second, path), 200, "")["undone"], 1)
	checkFlowBalance(second, 2975, 4)
}

func TestSkyCSVLegacyConflictAndForce(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("cash", 1000)
	f.create("/transactions", tx("expense", 100, "2026-12-05"))
	data := skyLegacy(t, skyExport(f, ""))
	req := object{"csv_content": data}
	p := previewCSV(f, req)
	eq(t, p["ready_count"], 0)
	eq(t, csvRow(p, 0)["status"], "duplicate")
	eq(t, p["conflicts"].([]any)[0].(object)["existing_id"], 1)
	eq(t, previewCSV(f, req), p)
	eq(t, f.request("POST", importPath, req, 200, "")["imported"], 0)
	archive := f.get("/backup/export")
	f.request("POST", "/backup/restore", archive, 200, "")
	eq(t, f.get("/backup/export")["data"], archive["data"])
	batch, lines := skyBackupLines(t, archive)
	delete(lines[0], "sky_match_id")
	batch["details"] = JSON(lines)
	f.request("POST", "/backup/restore", archive, 400, "")
	previewCSV(f, req)
	req["force_row_keys"] = []string{"row:2"}
	f.request("POST", importPath, req, 409, "")
	delete(req, "preview_token")
	f.request("POST", importPath, req, 409, "")
	forced := previewCSV(f, req)
	eq(t, forced["ready_count"], 1)
	eq(t, forced["conflicts"], p["conflicts"])
	res := f.request("POST", importPath, req, 200, "")
	eq(t, res["imported"], 1)
	checkFlowBalance(f, 800, 2)
	path := batchPath + "/" + JSON(res["batch_id"])
	eq(t, f.request("POST", path+"/undo", importUndoBody(f, path), 200, "")["undone"], 1)
	checkFlowBalance(f, 900, 3)
}

func TestSkyCSVEditedOriginAndRefund(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("cash", 10000)
	expense := tx("expense", 2000, "2026-12-01")
	f.create("/transactions", expense)
	refund := tx("income", 500, "2026-12-02")
	refund["refund_of_id"] = 1
	f.create("/transactions", refund)
	req := object{"csv_content": skyExport(f, "")}
	filtered := object{"csv_content": skyExport(f, "?type=income")}
	eq(t, csvRow(previewCSV(f, filtered), 0)["status"], "existing")
	expense["remark"] = "已核实"
	f.request("PUT", "/transactions/1", expense, 200, "")
	p := previewCSV(f, req)
	eq(t, csvRow(p, 1)["status"], "duplicate")
	eq(t, p["ready_count"], 0)
	eq(t, p["errors"], []any{})
	f.request("DELETE", "/transactions/2", nil, 200, "")
	f.request("POST", importPath, req, 409, "")
	eq(t, csvRow(previewCSV(f, req), 0)["status"], "invalid")
	eq(t, f.request("POST", importPath, req, 200, "")["imported"], 0)
	f.request("PUT", "/transactions/1", tx("expense", 2000, "2026-12-01"), 200, "")
	eq(t, previewCSV(f, req)["ready_count"], 1)
	eq(t, f.request("POST", importPath, req, 200, "")["imported"], 1)
	eq(t, rows(f.get("/transactions"))[0].(object)["refund_of_id"], 1)
	eq(t, previewCSV(f, req)["ready_count"], 0)
}

func TestSkyCSVShiftedIDsAndIdenticalPurchases(t *testing.T) {
	allowParallel(t)
	s := setupBooks(t)
	_, target := s.createBook("family")
	for _, f := range []*fixture{s.fixture, target} {
		f.account("cash", 100000)
	}
	for i := range 5 {
		target.create("/transactions", tx("expense", int64(10+i), "2026-11-18"))
	}
	for i := range 2 {
		s.create("/transactions", tx("expense", 2000, "2026-12-01"))
		refund := tx("income", int64(200+i), "2026-12-02")
		refund["refund_of_id"] = 1 + 2*i
		s.create("/transactions", refund)
	}
	req := object{"csv_content": skyExport(s.fixture, "")}
	p := previewCSV(target, req)
	eq(t, p["ready_count"], 4)
	eq(t, previewCSV(target, req), p)
	res := target.request("POST", importPath, req, 200, "")
	eq(t, res["imported"], 4)
	a, b := csvRow(res, 2)["transaction_id"], csvRow(res, 3)["transaction_id"]
	if a == b || JSON(a) == "3" || JSON(b) == "1" {
		t.Fatal("expected remapped original expenses")
	}
	live := rows(target.get("/transactions"))
	eq(t, live[0].(object)["refund_of_id"], b)
	eq(t, live[1].(object)["refund_of_id"], a)
	path := batchPath + "/" + JSON(res["batch_id"])
	archive := target.get("/backup/export")
	target.request("POST", "/backup/restore", archive, 200, "")
	eq(t, target.get("/backup/export")["data"], archive["data"])
	p = previewCSV(target, req)
	eq(t, p["ready_count"], 0)
	eq(t, p["duplicated"], 4)
	for i := range 4 {
		eq(t, csvRow(p, i)["status"], "existing")
		eq(t, csvRow(p, i)["transaction_id"], csvRow(res, i)["transaction_id"])
	}
	eq(t, target.request("POST", importPath, req, 200, "")["imported"], 0)
	eq(t, target.request("POST", path+"/undo", importUndoBody(target, path), 200, "")["undone"], 4)
	eq(t, target.get("/transactions")["total"], 5)
	eq(t, previewCSV(target, req)["ready_count"], 4)
	res = target.request("POST", importPath, req, 200, "")
	eq(t, res["imported"], 4)
	secondID := JSON(csvRow(res, 2)["transaction_id"])
	target.request("PUT", "/transactions/"+secondID, tx("expense", 2100, "2026-11-01"), 200, "")
	p = previewCSV(target, req)
	eq(t, p["ready_count"], 0)
	eq(t, csvRow(p, 2)["status"], "duplicate")
	eq(t, JSON(p["conflicts"].([]any)[0].(object)["existing_id"]), secondID)
}

func TestSkyCSVExternalOrderPriority(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("cash", 5000)
	expense := tx("expense", 300, "2026-12-01")
	expense["external_source"], expense["external_ref"] = "shop", "ORDER-A"
	f.create("/transactions", expense)
	data := skyExport(f, "")
	f.create("/transactions", tx("expense", 500, "2026-12-03"))
	for _, in := range []string{
		strings.Replace(data, ",shop,ORDER-A,", ",shop,ORDER-B,", 1),
		strings.Replace(skyExport(f, "?start=2026-12-03"), ",[],,,", ",[],shop,NEW,", 1),
	} {
		req := object{"csv_content": in}
		row := csvRow(previewCSV(f, req), 0)
		eq(t, row["status"], "duplicate")
		eq(t, strings.Contains(Str(row["reason"]), "外部订单"), true)
		eq(t, f.request("POST", importPath, req, 200, "")["imported"], 0)
	}
	expense["external_ref"] = "ORDER-B"
	f.create("/transactions", expense)
	req := object{"csv_content": strings.Replace(data, ",ORDER-A,", ",ORDER-B,", 1)}
	p := previewCSV(f, req)
	eq(t, csvRow(p, 0)["status"], "existing")
	eq(t, csvRow(p, 0)["transaction_id"], 3)
	eq(t, p["conflicts"], []any{})
	req["csv_content"] = Str(req["csv_content"]) + "2026-12-04,income,10,1,,,退款,[],,,false,4,1,\n"
	eq(t, csvRow(previewCSV(f, req), 1)["status"], "invalid")
	eq(t, f.request("POST", importPath, req, 200, "")["imported"], 0)
}

func TestSkyCSVLegacyMultiplicity(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("cash", 100000)
	first := tx("expense", 1000, "2026-12-01")
	first["tags"] = []string{"午餐"}
	f.create("/transactions", first)
	req := object{"csv_content": `occurred_on,type,amount_cents,account_id,remark,tags,exclude_from_stats,tx_id
2026-12-01,expense,1000,1,备注,"[""午餐""]",false,11
2026-12-01,expense,1000,1,备注,"[""午餐""]",false,12
2026-12-01,expense,1000,1,备注,"[""午餐""]",true,13
2026-12-01,expense,1000,1,备注,[],false,14`}
	p := previewCSV(f, req)
	eq(t, p["ready_count"], 3)
	eq(t, p["duplicated"], 1)
	eq(t, f.request("POST", importPath, req, 200, "")["imported"], 3)
	eq(t, previewCSV(f, req)["duplicated"], 4)
}

func TestSkyCSVForceKeepsCandidateClaimed(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("cash", 1000)
	f.create("/transactions", tx("expense", 100, "2026-12-01"))
	req := object{"csv_content": `occurred_on,type,amount_cents,account_id,remark,tx_id
2026-12-01,expense,100,1,备注,21
2026-12-01,expense,100,1,备注,22`}
	p := previewCSV(f, req)
	eq(t, csvRow(p, 0)["status"], "duplicate")
	eq(t, csvRow(p, 1)["status"], "ready")
	req["force_row_keys"] = []string{"row:2"}
	forced := previewCSV(f, req)
	eq(t, forced["ready_count"], 2)
	eq(t, forced["conflicts"], p["conflicts"])
	eq(t, f.request("POST", importPath, req, 200, "")["imported"], 2)
	eq(t, f.get("/transactions")["total"], 3)
}

func TestSkyCSVChangesIgnoreRemarkCRLF(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("cash", 1000)
	in := tx("expense", 100, "2026-12-01")
	in["remark"] = "第一行\r\n第二行"
	f.create("/transactions", in)
	req := object{"csv_content": skyExport(f, "")}
	in["amount_cents"] = 200
	f.request("PUT", "/transactions/1", in, 200, "")
	p := previewCSV(f, req)
	eq(t, p["conflicts"].([]any)[0].(object)["reason"], "同一来源的金额已变化")
}
