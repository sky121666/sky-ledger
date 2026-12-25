package main

import (
	"fmt"
	"testing"
)

func mergedWechatOrder(t *testing.T) (*fixture, object, object) {
	t.Helper()
	f := setup(t)
	f.account("bank", 10000)
	bill := wechatBill("零钱", "WX1", "WX2")
	previewCSV(f, bill)
	eq(t, f.request("POST", importPath, bill, 200, "")["imported"], 2)
	txs := rows(f.get("/transactions"))
	dup, orig := txs[0].(object), txs[1].(object)
	eq(t, dup["suspect_of_id"], orig["id"])
	res := f.request("POST", fmt.Sprintf("/transactions/%v/resolve-duplicate", dup["id"]), object{
		"action": "merge", "base_updated_at": dup["updated_at"], "original_updated_at": orig["updated_at"],
	}, 200, "")
	merged := res["transaction"].(object)
	eq(t, merged["id"], orig["id"])
	eq(t, merged["external_ref"], "WX1")
	checkFlowBalance(f, 8150, 3)
	in := tx("expense", 1850, "2026-12-18")
	in["remark"], in["external_source"], in["external_ref"] = dup["remark"], "wechat", "WX2"
	return f, merged, in
}

func TestMergedOrderReplay(t *testing.T) {
	allowParallel(t)
	testMergedOrderReplay(t, false)
}

func TestMergedOrderOriginalReplayAfterEdit(t *testing.T) {
	allowParallel(t)
	testMergedOrderReplay(t, true)
}

func testMergedOrderReplay(t *testing.T, edit bool) {
	t.Helper()
	for _, entry := range []string{"manual", "sync", "webhook", "platform_csv", "standard_csv", "conflict"} {
		t.Run(entry, func(t *testing.T) {
			f, merged, in := mergedWechatOrder(t)
			entries := 3
			if edit {
				in["external_ref"] = merged["external_ref"]
				merged = f.request("PUT", fmt.Sprintf("/transactions/%v", merged["id"]), orderInput("custom", "edited"), 200, "")
				eq(t, merged["external_ref"], "edited")
				entries = 5
			}
			switch entry {
			case "manual":
				in["external_source"], in["external_ref"] = " WeChat ", " "+Str(in["external_ref"])+" "
				in["force_duplicate"] = true
				eq(t, f.create("/transactions", in), merged)
			case "sync":
				op := object{"operations": []object{{"action": "create", "op_id": "repeat-order", "payload": in}}}
				for range 2 {
					r := f.request("POST", "/transactions/sync", op, 200, "")["results"].([]any)[0].(object)
					eq(t, r["status"], "duplicate_ignored")
					eq(t, r["transaction"], merged)
				}
			case "webhook":
				wh := f.create("/webhooks/tokens", object{"name": "replay", "default_account_id": 1})
				wf := &fixture{t: t, r: f.r, token: Str(wh["token"])}
				eq(t, wf.create("/webhooks/quick-record", in)["transaction"], merged)
				eq(t, rows(f.get("/webhooks/tokens"))[0].(object)["use_count"], 0)
			case "platform_csv", "standard_csv":
				bill := wechatBill("零钱", "WX1", "WX2")
				if entry == "standard_csv" {
					bill = object{"csv_content": skyOrderHeader + "2026-12-18,expense,1850,1,wechat,WX1\n2026-12-18,expense,1850,1,wechat,WX2"}
				}
				for _, r := range []object{previewCSV(f, bill), f.request("POST", importPath, bill, 200, "")} {
					eq(t, r["imported"], 0)
					for i := range 2 {
						eq(t, csvRow(r, i)["status"], "existing")
						eq(t, csvRow(r, i)["transaction_id"], merged["id"])
					}
				}
			case "conflict":
				in["amount_cents"] = 1851
				f.request("POST", "/transactions", in, 409, "")
			}
			eq(t, f.get("/transactions")["total"], 1)
			checkFlowBalance(f, 8150, entries)
		})
	}
}

func TestMergedOrderDeletedTargetAndLiveReplacement(t *testing.T) {
	allowParallel(t)
	f, merged, in := mergedWechatOrder(t)
	f.request("DELETE", fmt.Sprintf("/transactions/%v", merged["id"]), nil, 200, "")
	bill := wechatBill("零钱", "WX2")
	eq(t, csvRow(previewCSV(f, bill), 0)["status"], "recoverable")
	replacement := f.create("/transactions", in)
	if replacement["id"] == merged["id"] {
		t.Fatalf("replayed deleted transaction %v", merged["id"])
	}
	eq(t, f.create("/transactions", in), replacement)
	eq(t, csvRow(previewCSV(f, bill), 0)["transaction_id"], replacement["id"])
	eq(t, f.get("/transactions")["total"], 1)
	checkFlowBalance(f, 8150, 5)
}

func mergeExternalOrders(t *testing.T, f *fixture, first, second object) object {
	t.Helper()
	orig := f.create("/transactions", first)
	dup := f.create("/transactions", second)
	eq(t, dup["suspect_of_id"], orig["id"])
	res := f.request("POST", fmt.Sprintf("/transactions/%v/resolve-duplicate", dup["id"]), object{
		"action": "merge", "base_updated_at": dup["updated_at"], "original_updated_at": orig["updated_at"],
	}, 200, "")
	merged := res["transaction"].(object)
	eq(t, merged["id"], orig["id"])
	return merged
}

func orderInput(source, ref string) object {
	in := tx("expense", 1850, "2026-12-18")
	in["external_source"], in["external_ref"] = source, ref
	return in
}

func TestMergedOrderWithoutBillMarker(t *testing.T) {
	allowParallel(t)
	for _, sample := range []struct{ first, second, other object }{
		{orderInput("wechat", "WX1"), orderInput("wechat", "WX2"), orderInput("alipay", "WX2")},
		{orderInput("wechat", "SAME"), orderInput("alipay", "SAME"), orderInput("shop", "SAME")},
		{orderInput("shop", "A"), orderInput("shop:cn", "B"), orderInput("shop", "cn:B")},
		{orderInput("", "A"), orderInput("partner", "B"), orderInput("partner", "A")},
	} {
		t.Run(Str(sample.second["external_source"]), func(t *testing.T) {
			f := setup(t)
			f.account("bank", 10000)
			merged := mergeExternalOrders(t, f, sample.first, sample.second)
			eq(t, merged["external_source"], sample.first["external_source"])
			eq(t, merged["external_ref"], sample.first["external_ref"])
			eq(t, f.create("/transactions", sample.first), merged)
			eq(t, f.create("/transactions", sample.second), merged)
			if sample.second["external_source"] == "wechat" {
				bill := wechatBill("零钱", "WX2")
				eq(t, csvRow(previewCSV(f, bill), 0)["transaction_id"], merged["id"])
				eq(t, f.request("POST", importPath, bill, 200, "")["imported"], 0)
			}
			checkFlowBalance(f, 8150, 3)
			f.create("/transactions", sample.other)
			eq(t, f.get("/transactions")["total"], 2)
			checkFlowBalance(f, 6300, 4)
		})
	}
}

func TestMergedOrderHistoryClaim(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("bank", 10000)
	first, second := orderInput("shop", "A"), orderInput("shop", "B")
	merged := mergeExternalOrders(t, f, first, second)
	path := fmt.Sprintf("/transactions/%v", merged["id"])
	f.request("DELETE", path, nil, 200, "")
	restore := historyBody(t, f.get(trashPath), 0, "restore")
	f.create("/transactions", second)
	f.request("POST", path+"/restore", restore, 409, "")
	eq(t, f.get("/transactions")["total"], 1)
	checkFlowBalance(f, 8150, 5)
}

func TestMergedOrderReimportAfterManualTargetDeleted(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("bank", 10000)
	in := orderInput("wechat", "WX2")
	first := mergeExternalOrders(t, f, orderInput("wechat", "WX1"), in)
	f.request("DELETE", fmt.Sprintf("/transactions/%v", first["id"]), nil, 200, "")

	// A later platform import owns WX2. The old manual alias is now stale.
	bill := wechatBill("零钱", "WX1", "WX2")
	previewCSV(f, bill)
	eq(t, f.request("POST", importPath, bill, 200, "")["imported"], 2)
	txs := rows(f.get("/transactions"))
	dup, orig := txs[0].(object), txs[1].(object)
	res := f.request("POST", fmt.Sprintf("/transactions/%v/resolve-duplicate", dup["id"]), object{
		"action": "merge", "base_updated_at": dup["updated_at"], "original_updated_at": orig["updated_at"],
	}, 200, "")
	eq(t, csvRow(previewCSV(f, bill), 1)["transaction_id"], orig["id"])
	eq(t, f.create("/transactions", in), res["transaction"])
	checkFlowBalance(f, 8150, 7)
}

func TestMergedOrderLiveReferencePrecedesAlias(t *testing.T) {
	allowParallel(t)
	f, _, in := mergedWechatOrder(t)
	replacement := f.create("/transactions", tx("expense", 600, "2026-12-18"))
	in["amount_cents"] = 600
	live := f.request("PUT", fmt.Sprintf("/transactions/%v", replacement["id"]), in, 200, "")
	eq(t, f.create("/transactions", in), live)
	eq(t, csvRow(previewCSV(f, wechatBill("零钱", "WX2")), 0)["transaction_id"], live["id"])
	checkFlowBalance(f, 7550, 6)
}

func TestMergedOrderBackfilledReferenceSurvivesChange(t *testing.T) {
	allowParallel(t)
	for _, action := range []string{"edit", "rollback"} {
		t.Run(action, func(t *testing.T) {
			f := setup(t)
			f.account("bank", 10000)
			in := orderInput("shop", "B")
			merged := mergeExternalOrders(t, f, orderInput("", ""), in)
			eq(t, merged["external_source"], "shop")
			eq(t, merged["external_ref"], "B")
			path := fmt.Sprintf("/transactions/%v", merged["id"])
			var current object
			if action == "edit" {
				current = f.request("PUT", path, orderInput("shop", "C"), 200, "")
				eq(t, current["external_ref"], "C")
			} else {
				body := historyBody(t, f.get(path+"/history"), 0, "rollback")
				current = f.request("POST", path+"/rollback", body, 200, "")
				eq(t, current["external_ref"], "")
			}
			checkFlowBalance(f, 8150, 5)
			eq(t, f.create("/transactions", in), current)
			eq(t, f.get("/transactions")["total"], 1)
			checkFlowBalance(f, 8150, 5)
		})
	}
}

func TestMergedOrderSurvivesUnrelatedClientKeyDeletion(t *testing.T) {
	allowParallel(t)
	f, merged, in := mergedWechatOrder(t)
	unrelated := tx("income", 300, "2026-12-01")
	unrelated["client_key"] = "bill:wx:WX2"
	other := f.create("/transactions", unrelated)
	f.request("DELETE", fmt.Sprintf("/transactions/%v", other["id"]), nil, 200, "")
	eq(t, f.create("/transactions", in), merged)
	eq(t, csvRow(previewCSV(f, wechatBill("零钱", "WX2")), 0)["transaction_id"], merged["id"])
	eq(t, f.get("/transactions")["total"], 1)
	checkFlowBalance(f, 8150, 5)
}

func TestMergedOrderLegacyBillClaims(t *testing.T) {
	allowParallel(t)
	f, merged, _ := mergedWechatOrder(t)
	current := f.request("PUT", fmt.Sprintf("/transactions/%v", merged["id"]), orderInput("custom", "edited"), 200, "")
	// Older backups only carried the original bill and the redirected bill.
	backup := f.get("/backup/export")
	data := backup["data"].(object)
	var bills []any
	for _, row := range data["requests"].([]any) {
		switch row.(object)["key"] {
		case "bill:wx:WX1", "bill:wx:WX2":
			bills = append(bills, row)
		}
	}
	eq(t, len(bills), 2)
	data["requests"] = bills
	f.request("POST", "/backup/restore", backup, 200, "")
	for _, ref := range []string{"WX1", "WX2"} {
		eq(t, f.create("/transactions", orderInput("wechat", ref)), current)
	}
	checkFlowBalance(f, 8150, 5)

	// Sequence gaps or concurrent writes can separate the two history events.
	for _, raw := range data["transaction_history"].([]any) {
		row := raw.(object)
		row["id"] = 2 * objID(row)
	}
	f.request("POST", "/backup/restore", backup, 200, "")
	eq(t, f.create("/transactions", orderInput("wechat", "WX1")), current)
	checkFlowBalance(f, 8150, 5)

	// Without the merge snapshots, WX2's redirect cannot prove when WX1 changed.
	data["transaction_history"] = []any{}
	f.request("POST", "/backup/restore", backup, 200, "")
	eq(t, f.create("/transactions", orderInput("wechat", "WX2")), current)
	eq(t, f.create("/transactions", orderInput("wechat", "WX1"))["external_ref"], "WX1")
	checkFlowBalance(f, 6300, 6)
}

func TestMergedOrderNeedsMergeEvidence(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("bank", 10000)
	bill := wechatBill("零钱", "WX1")
	previewCSV(f, bill)
	eq(t, f.request("POST", importPath, bill, 200, "")["imported"], 1)
	f.request("PUT", "/transactions/1", orderInput("custom", "edited"), 200, "")
	f.create("/transactions", orderInput("wechat", "WX1"))
	eq(t, f.get("/transactions")["total"], 2)
	checkFlowBalance(f, 6300, 4)
}

func TestMergedOrderEditedBeforeMerge(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("bank", 10000)
	bill := wechatBill("零钱", "WX1", "WX2")
	previewCSV(f, bill)
	eq(t, f.request("POST", importPath, bill, 200, "")["imported"], 2)
	dup := rows(f.get("/transactions"))[0].(object)
	orig := f.request("PUT", "/transactions/1", orderInput("wechat", "WX0"), 200, "")
	eq(t, dup["suspect_of_id"], orig["id"])
	res := f.request("POST", fmt.Sprintf("/transactions/%v/resolve-duplicate", dup["id"]), object{
		"action": "merge", "base_updated_at": dup["updated_at"], "original_updated_at": orig["updated_at"],
	}, 200, "")
	for _, ref := range []string{"WX0", "WX2"} {
		eq(t, f.create("/transactions", orderInput("wechat", ref)), res["transaction"])
	}
	created := f.create("/transactions", orderInput("wechat", "WX1"))
	eq(t, created["external_ref"], "WX1")
	eq(t, f.get("/transactions")["total"], 2)
	checkFlowBalance(f, 6300, 6)
}

func TestMergedOrderRepeatedMergeAndRestore(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("bank", 10000)
	merged := mergeExternalOrders(t, f, orderInput("shop", "A"), orderInput("shop", "B"))
	path := fmt.Sprintf("/transactions/%v", merged["id"])
	edited := f.request("PUT", path, orderInput("shop", "C"), 200, "")
	dup := f.create("/transactions", orderInput("shop", "D"))
	eq(t, dup["suspect_of_id"], edited["id"])
	f.request("POST", fmt.Sprintf("/transactions/%v/resolve-duplicate", dup["id"]), object{
		"action": "merge", "base_updated_at": dup["updated_at"], "original_updated_at": edited["updated_at"],
	}, 200, "")
	f.request("PUT", path, orderInput("custom", "edited"), 200, "")
	f.request("DELETE", path, nil, 200, "")
	current := f.request("POST", path+"/restore", historyBody(t, f.get(trashPath), 0, "restore"), 200, "")
	for _, ref := range []string{"A", "B", "C", "D"} {
		eq(t, f.create("/transactions", orderInput("shop", ref)), current)
	}
	eq(t, f.get("/transactions")["total"], 1)
	checkFlowBalance(f, 8150, 11)
}

func TestMergedOrderIdempotencyKeyIsNotBillEvidence(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("bank", 10000)
	first := orderInput("shop", "A")
	orig := f.request("POST", "/transactions", first, 201, "bill:wx:UNRELATED")
	dup := f.create("/transactions", orderInput("shop", "B"))
	res := f.request("POST", fmt.Sprintf("/transactions/%v/resolve-duplicate", dup["id"]), object{
		"action": "merge", "base_updated_at": dup["updated_at"], "original_updated_at": orig["updated_at"],
	}, 200, "")
	eq(t, f.request("POST", "/transactions", first, 201, "bill:wx:UNRELATED"), res["transaction"])
	f.create("/transactions", orderInput("wechat", "UNRELATED"))
	eq(t, f.get("/transactions")["total"], 2)
	checkFlowBalance(f, 6300, 4)
}
