package main

import "testing"

func TestSkyCSVExistingCategories(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("cash", 10000)
	meal := tx("expense", 1200, "2026-12-01")
	meal["category_id"], meal["remark"] = 1, "沙拉轻食"
	f.create("/transactions", meal)
	ride := tx("expense", 200, "2026-12-02")
	ride["category_id"], ride["remark"] = 2, "公交出行"
	ride["external_source"], ride["external_ref"] = "bus", "RIDE-1"
	f.create("/transactions", ride)
	f.create("/transactions", tx("expense", 100, "2026-12-03"))
	refund := tx("income", 300, "2026-12-04")
	refund["refund_of_id"] = 1
	f.create("/transactions", refund)

	p := previewCSV(f, object{"csv_content": skyExport(f, "")})
	eq(t, p["ready_count"], 0)
	eq(t, p["duplicated"], 4)
	for i, want := range []struct {
		id       int
		category any
		name     string
	}{
		{4, nil, "餐饮"}, // Refund inherits the name only.
		{3, nil, ""},
		{2, 2, "交通"},
		{1, 1, "餐饮"},
	} {
		row := csvRow(p, i)
		eq(t, row["status"], "existing")
		eq(t, row["transaction_id"], want.id)
		eq(t, row["category_id"], want.category)
		if row["category_name"] != want.name {
			t.Errorf("transaction #%d category_name = %q, want %q", want.id, row["category_name"], want.name)
		}
	}

	// A file without transaction or category IDs must use the live order.
	order := object{"csv_content": "type,account_id,external_source,external_ref\nexpense,1,bus,RIDE-1"}
	row := csvRow(previewCSV(f, order), 0)
	eq(t, row["status"], "existing")
	eq(t, row["transaction_id"], 2)
	eq(t, row["category_id"], 2)
	eq(t, row["category_name"], "交通")
	eq(t, row["amount_cents"], 200)
	eq(t, row["occurred_on"], "2026-12-02")
	eq(t, f.get(batchPath)["total"], 0)
	checkFlowBalance(f, 8800, 4)
}

func TestSkyCSVExistingCategoryAcrossBooks(t *testing.T) {
	allowParallel(t)
	s := setupBooks(t)
	_, target := s.createBook("family")
	s.account("cash", 5000)
	target.account("cash", 10000)
	meal := tx("expense", 1200, "2026-12-01")
	meal["category_id"] = 1
	s.create("/transactions", meal)
	req := object{"csv_content": skyExport(s.fixture, "")}
	eq(t, previewCSV(target, req)["ready_count"], 1)
	result := target.request("POST", importPath, req, 200, "")
	eq(t, result["imported"], 1)
	eq(t, csvRow(previewCSV(target, req), 0)["status"], "existing")

	// Renaming the target category changes the preview, not the receipt.
	target.request("PUT", "/categories/1", object{"name": "家庭餐费"}, 200, "")
	target.request("POST", importPath, req, 409, "")
	row := csvRow(previewCSV(target, req), 0)
	eq(t, row["status"], "existing")
	eq(t, row["transaction_id"], csvRow(result, 0)["transaction_id"])
	eq(t, row["category_id"], 1)
	eq(t, row["category_name"], "家庭餐费")
	eq(t, target.request("POST", importPath, req, 200, "")["imported"], 0)
	eq(t, csvRow(previewCSV(s.fixture, req), 0)["category_name"], "餐饮")
	checkFlowBalance(target, 8800, 1)
	checkFlowBalance(s.fixture, 3800, 1)
}
