package main

import (
	"strings"
	"testing"
)

func commitSkyCSV(f *fixture, req object) object {
	f.t.Helper()
	previewCSV(f, req)
	return f.request("POST", importPath, req, 200, "")
}

func TestSkyCSVAmbiguousRefundParent(t *testing.T) {
	allowParallel(t)
	for _, amount := range []string{"2000", "bad"} {
		t.Run(amount, func(t *testing.T) {
			f := setup(t)
			f.account("cash", 100000)
			req := object{"csv_content": "occurred_on,type,amount_cents,account_id,remark,tx_id,refund_of_tx_id\n" +
				"2026-12-01,expense,1000,1,甲商店,1,\n" +
				"2026-12-02,expense," + amount + ",1,乙商店,1,\n" +
				"2026-12-03,income,500,1,乙商店退款,2,1"}
			preview := previewCSV(f, req)
			result := f.request("POST", importPath, req, 200, "")
			for _, m := range []object{preview, result} {
				eq(t, csvRow(m, 1)["status"], "invalid")
				eq(t, csvRow(m, 2)["status"], "invalid")
			}
			eq(t, result["imported"], 1)
			eq(t, rows(f.get("/transactions"))[0].(object)["refunded_cents"], 0)
			checkFlowBalance(f, 99000, 1)
		})
	}
}

func TestSkyCSVSameOriginKeepReplay(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("cash", 100000)
	f.create("/transactions", tx("expense", 1000, "2026-12-01"))
	data := skyExport(f, "")
	req := object{"csv_content": strings.Replace(data, ",1000,", ",2000,", 1), "force_row_keys": []string{"row:2"}}
	second := commitSkyCSV(f, req)
	eq(t, second["imported"], 1)
	for _, r := range []object{previewCSV(f, req), commitSkyCSV(f, req)} {
		eq(t, csvRow(r, 0)["status"], "existing")
		eq(t, csvRow(r, 0)["transaction_id"], csvRow(second, 0)["transaction_id"])
		eq(t, r["imported"], 0)
		eq(t, r["conflicts"], []any{})
	}
	eq(t, csvRow(previewCSV(f, object{"csv_content": data}), 0)["transaction_id"], 1)
	checkFlowBalance(f, 97000, 2)
}

func TestSkyCSVUndoKeepsOtherReceipts(t *testing.T) {
	allowParallel(t)
	src := setupBooks(t)
	_, f := src.createBook("family")
	src.account("cash", 100000)
	src.create("/transactions", tx("expense", 1000, "2026-12-01"))
	f.account("cash", 100000)
	data := skyExport(src.fixture, "")
	a := object{"csv_content": data}
	b := object{"csv_content": strings.Replace(data, ",1000,", ",2000,", 1), "force_row_keys": []string{"row:2"}}
	first := commitSkyCSV(f, a)
	eq(t, first["imported"], 1)
	// A single plain receipt is still the original three-field JSON object.
	claims := f.get("/backup/export")["data"].(object)["requests"].([]any)
	eq(t, len(claims), 1)
	receipt := Decode(Str(claims[0].(object)["response"]))
	eq(t, len(receipt), 3)
	eq(t, receipt["sky_transaction_id"], csvRow(first, 0)["transaction_id"])
	eq(t, len(Str(receipt["fingerprint"])), 64)
	eq(t, Str(receipt["created_at"]) != "", true)
	second := commitSkyCSV(f, b)
	eq(t, second["imported"], 1)
	archive := f.get("/backup/export")
	f.request("POST", "/backup/restore", archive, 200, "")
	eq(t, f.get("/backup/export")["data"], archive["data"])
	for _, pair := range [][2]object{{a, first}, {b, second}} {
		current := csvRow(previewCSV(f, pair[0]), 0)
		eq(t, current["status"], "existing")
		eq(t, current["transaction_id"], csvRow(pair[1], 0)["transaction_id"])
	}
	path := batchPath + "/" + JSON(second["batch_id"])
	eq(t, f.request("POST", path+"/undo", importUndoBody(f, path), 200, "")["undone"], 1)
	delete(b, "force_row_keys")
	replay := commitSkyCSV(f, b)
	eq(t, csvRow(replay, 0)["status"], "duplicate")
	eq(t, replay["imported"], 0)
	eq(t, replay["conflicts"].([]any)[0].(object)["existing_id"], csvRow(first, 0)["transaction_id"])
	original := csvRow(previewCSV(f, a), 0)
	eq(t, original["status"], "existing")
	eq(t, original["transaction_id"], csvRow(first, 0)["transaction_id"])
	checkFlowBalance(f, 99000, 3)
}

func TestSkyCSVRuleAndEditedVersions(t *testing.T) {
	allowParallel(t)
	s := setupBooks(t)
	_, f := s.createBook("family")
	s.account("cash", 100000)
	s.create("/transactions", tx("expense", 1000, "2026-12-01"))
	f.account("cash", 100000)
	f.create("/rules", testCategoryRule("description", "exact", "备注", 2, 3))
	data := skyExport(s.fixture, "")
	versions := []string{data, strings.Replace(data, ",1000,", ",2000,", 1), strings.Replace(data, ",1000,", ",3000,", 1)}
	ids := make([]any, len(versions))
	for i, version := range versions {
		result := commitSkyCSV(f, object{"csv_content": version, "force_row_keys": []string{"row:2"}})
		eq(t, result["imported"], 1)
		eq(t, csvRow(result, 0)["category_id"], 2)
		ids[i] = csvRow(result, 0)["transaction_id"]
	}
	for i, version := range versions {
		r := csvRow(previewCSV(f, object{"csv_content": version}), 0)
		eq(t, r["status"], "existing")
		eq(t, r["transaction_id"], ids[i])
	}
	checkFlowBalance(f, 94000, 3)
	f.request("PUT", "/transactions/"+JSON(ids[1]), tx("expense", 2100, "2026-12-02"), 200, "")
	f.request("DELETE", "/transactions/"+JSON(ids[2]), nil, 200, "")
	for i, version := range versions {
		result := commitSkyCSV(f, object{"csv_content": version})
		eq(t, result["imported"], 0)
		if i == 0 {
			eq(t, csvRow(result, 0)["transaction_id"], ids[i])
		} else {
			eq(t, csvRow(result, 0)["status"], "duplicate")
		}
	}
	checkFlowBalance(f, 96900, 6)
}

func TestSkyCSVRepeatedIdentityHeaders(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("cash", 100000)
	for _, header := range []string{"tx_id", "refund_of_tx_id", "sky_origin"} {
		req := object{"csv_content": "occurred_on,type,amount_cents,account_id,tx_id,refund_of_tx_id,sky_origin," + header +
			"\n2026-12-01,expense,1000,1,1,,,2\n2026-12-02,expense,2000,1,3,,,2"}
		for _, dry := range []bool{true, false} {
			req["dry_run"] = dry
			f.request("POST", importPath, req, 400, "")
		}
	}
	eq(t, f.get(batchPath)["total"], 0)
	eq(t, f.get("/transactions")["total"], 0)
}

func TestSkyCSVLegacyRuleCategory(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("cash", 100000)
	f.create("/rules", testCategoryRule("description", "exact", "备注", 2, 3))
	req := object{"csv_content": "occurred_on,type,amount_cents,account_id,remark,category_id,tx_id\n2026-12-01,expense,1000,1,备注,,1"}
	first := commitSkyCSV(f, req)
	eq(t, first["imported"], 1)
	eq(t, csvRow(first, 0)["category_id"], 2)
	for range 2 {
		replay := commitSkyCSV(f, req)
		eq(t, csvRow(replay, 0)["status"], "duplicate")
		eq(t, replay["imported"], 0)
	}
	checkFlowBalance(f, 99000, 1)
	req["csv_content"] = "occurred_on,type,amount_cents,account_id\n2026-12-01,expense,1000,1"
	for range 2 {
		eq(t, commitSkyCSV(f, req)["imported"], 1)
	}
	checkFlowBalance(f, 97000, 3)
}

func TestSkyCSVReassignedOrderMissingAmount(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("cash", 100000)
	a := tx("expense", 1000, "2026-12-01")
	a["external_source"], a["external_ref"] = "shop", "ORDER-A"
	f.create("/transactions", a)
	data := skyExport(f, "")
	a["external_ref"], a["remark"] = "ORDER-B", "其他商店"
	f.create("/transactions", a)
	data = strings.Replace(data, ",ORDER-A,", ",ORDER-B,", 1)
	data += "2026-12-04,income,10,1,,,原订单退款,[],,,false,4,1,\n"
	for _, amount := range []string{"0", ""} {
		req := object{"csv_content": strings.Replace(data, ",1000,", ","+amount+",", 1)}
		r := commitSkyCSV(f, req)
		eq(t, csvRow(r, 0)["status"], "existing")
		eq(t, csvRow(r, 0)["transaction_id"], 2)
		eq(t, csvRow(r, 1)["status"], "invalid")
		eq(t, r["imported"], 0)
	}
	checkFlowBalance(f, 98000, 2)
}

func TestSkyCSVRefundOrderParentMismatch(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("cash", 100000)
	f.create("/transactions", tx("expense", 1000, "2026-12-01"))
	f.create("/transactions", tx("expense", 2000, "2026-12-02"))
	r := tx("income", 300, "2026-12-03")
	r["external_source"], r["external_ref"], r["refund_of_id"] = "shop", "REFUND", 1
	f.create("/transactions", r)
	data := strings.Replace(skyExport(f, ""), ",false,3,1,", ",false,3,2,", 1)
	req := object{"csv_content": data}
	result := commitSkyCSV(f, req)
	eq(t, result["imported"], 0)
	eq(t, csvRow(result, 0)["status"], "invalid")
	eq(t, strings.Contains(Str(csvRow(result, 0)["reason"]), "关联已有支出 #2"), false)
	eq(t, rows(f.get("/transactions"))[0].(object)["refund_of_id"], 1)
}

func TestSkyCSVRemappedRefundOnly(t *testing.T) {
	allowParallel(t)
	s := setupBooks(t)
	_, f := s.createBook("family")
	s.account("cash", 100000)
	f.account("cash", 100000)
	prior := f.create("/transactions", tx("expense", 2000, "2026-11-30"))
	source := s.create("/transactions", tx("expense", 1000, "2026-12-01"))
	r := tx("income", 300, "2026-12-03")
	r["refund_of_id"] = source["id"]
	s.create("/transactions", r)
	all := commitSkyCSV(f, object{"csv_content": skyExport(s.fixture, "")})
	eq(t, all["imported"], 2)
	// A rolled-back preview still advances PostgreSQL sequences.
	parentID := csvRow(all, 1)["transaction_id"]
	if parentID == nil || parentID == source["id"] || parentID == prior["id"] {
		t.Fatalf("expected a remapped expense ID, got %v", parentID)
	}
	data := skyExport(s.fixture, "?type=income")
	req := object{"csv_content": data}
	original := csvRow(previewCSV(f, req), 0)
	eq(t, original["status"], "existing")
	eq(t, original["transaction_id"], csvRow(all, 0)["transaction_id"])
	req["csv_content"] = strings.Replace(data, ",false,2,1,", ",false,2,2,", 1)
	eq(t, csvRow(previewCSV(f, req), 0)["status"], "invalid")
	page := f.get("/transactions")
	eq(t, page["total"], 3)
	live := rows(page)
	eq(t, len(live), 3)
	refund, expense, other := live[0].(object), live[1].(object), live[2].(object)
	eq(t, refund["id"], csvRow(all, 0)["transaction_id"])
	eq(t, refund["type"], "income")
	eq(t, refund["occurred_on"], "2026-12-03")
	eq(t, refund["amount_cents"], 300)
	eq(t, refund["refund_of_id"], parentID)
	eq(t, expense["id"], parentID)
	eq(t, expense["type"], "expense")
	eq(t, expense["occurred_on"], "2026-12-01")
	eq(t, expense["amount_cents"], 1000)
	eq(t, expense["refunded_cents"], 300)
	eq(t, expense["refund_of_id"], nil)
	eq(t, other["id"], prior["id"])
	eq(t, other["refunded_cents"], 0)
	eq(t, other["refund_of_id"], nil)
}
