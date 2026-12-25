package main

import (
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestOfflineSyncHardAndSoftDeduplication(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	accID := f.create("/accounts", object{"name": "现金", "type": "cash", "initial_balance_cents": 100000})["id"]
	// Hard dedup via client_key & Idempotency-Key.
	t1 := f.create("/transactions", object{
		"type": "expense", "amount_cents": 1500, "account_id": accID,
		"occurred_on": "2026-12-20", "remark": "瑞幸咖啡", "client_key": "ck-alpha",
	})
	t1Dup := f.create("/transactions", object{
		"type": "expense", "amount_cents": 1500, "account_id": accID,
		"occurred_on": "2026-12-20", "remark": "瑞幸咖啡", "client_key": "ck-alpha",
	})
	eq(t, t1Dup["id"], t1["id"])
	t1Hdr := f.request("POST", "/transactions", object{
		"type": "expense", "amount_cents": 1500, "account_id": accID,
		"occurred_on": "2026-12-20", "remark": "瑞幸咖啡",
	}, 201, "ck-alpha")
	eq(t, t1Hdr["id"], t1["id"])

	// Hard dedup via external_ref including webhook passthrough.
	whTok := Str(f.create("/webhooks/tokens", object{"name": "shortcut", "default_account_id": accID})["token"])
	callWebhook := func(body string) object {
		req := httptest.NewRequest("POST", "/api/v1/webhooks/quick-record", strings.NewReader(body))
		req.Header.Set("Authorization", "Bearer "+whTok)
		w := httptest.NewRecorder()
		f.r.ServeHTTP(w, req)
		if w.Code != 201 {
			t.Fatalf("webhook got %d: %s", w.Code, w.Body.String())
		}
		return Decode(w.Body.String())["transaction"].(object)
	}
	wh1 := callWebhook(`{"amount_cents":2800,"remark":"美团外卖","occurred_on":"2026-12-20","external_ref":"wx-order-999","client_key":"wh-ck-1"}`)
	wh2 := callWebhook(`{"amount_cents":2800,"remark":"美团外卖","occurred_on":"2026-12-20","external_ref":"wx-order-999","client_key":"wh-ck-2"}`)
	eq(t, wh2["id"], wh1["id"])
	whTokens := rows(f.get("/webhooks/tokens"))
	eq(t, whTokens[0].(object)["use_count"], 1)

	// Different remarks same day/amount/account must NOT false-positive.
	other := f.create("/transactions", object{
		"type": "expense", "amount_cents": 1500, "account_id": accID,
		"occurred_on": "2026-12-20", "remark": "地铁通勤", "client_key": "ck-other",
	})
	if other["suspect_of_id"] != nil {
		t.Fatalf("unrelated remark falsely flagged as duplicate: %v", other)
	}

	// Soft dedup: same day + amount + similar remark flagged as suspect; ±1 day same account + similar remark also flagged.
	dupSame := f.create("/transactions", object{
		"type": "expense", "amount_cents": 1500, "account_id": accID,
		"occurred_on": "2026-12-20", "remark": "瑞幸生椰咖啡", "tags": []string{"手机记账"}, "client_key": "ck-dup-same",
	})
	eq(t, dupSame["suspect_of_id"], t1["id"])

	dupNext := f.create("/transactions", object{
		"type": "expense", "amount_cents": 1500, "account_id": accID,
		"occurred_on": "2026-12-21", "remark": "瑞幸咖啡", "client_key": "ck-dup-next",
	})
	eq(t, dupNext["suspect_of_id"], t1["id"])

	dups := rows(f.get("/transactions/duplicates"))
	eq(t, len(dups), 2)

	// Keep one suspect.
	keepRes := f.request("POST", fmt.Sprintf("/transactions/%v/resolve-duplicate", dupNext["id"]), object{"action": "keep"}, 200, "")
	if keepRes["transaction"].(object)["suspect_of_id"] != nil {
		t.Fatalf("keep did not clear suspect_of_id: %v", keepRes)
	}

	// Merge the other suspect into original; tags unioned, distinct remarks joined, balance rolled back once.
	mergeRes := f.request("POST", fmt.Sprintf("/transactions/%v/resolve-duplicate", dupSame["id"]), object{
		"action": "merge", "base_updated_at": dupSame["updated_at"], "original_updated_at": t1["updated_at"],
	}, 200, "")
	mergedTx := mergeRes["transaction"].(object)
	eq(t, mergedTx["id"], t1["id"])
	eq(t, mergedTx["tags"], []string{"手机记账"})
	eq(t, mergedTx["remark"], "瑞幸咖啡 / 瑞幸生椰咖啡")
	eq(t, len(rows(f.get("/transactions/duplicates"))), 0)

	// Expected balance: 100000 - 1500 (t1) - 2800 (wh1) - 1500 (other) - 1500 (dupNext kept) = 92700.
	accs := rows(f.get("/accounts"))
	eq(t, accs[0].(object)["balance_cents"], 92700)
}

func TestOptimisticConcurrencyAndBatchSyncSavepoints(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	accID := f.create("/accounts", object{"name": "招行", "type": "bank", "initial_balance_cents": 50000})["id"]
	tx := f.create("/transactions", object{
		"type": "expense", "amount_cents": 2000, "account_id": accID,
		"occurred_on": "2026-12-20", "remark": "午饭", "client_key": "sync-base",
	})
	id := tx["id"]
	stale := "2020-01-01T00:00:00Z"

	// Direct PUT and DELETE reject stale version with 409.
	f.request("PUT", fmt.Sprintf("/transactions/%v", id), object{
		"type": "expense", "amount_cents": 2500, "account_id": accID,
		"occurred_on": "2026-12-20", "remark": "改1", "base_updated_at": stale,
	}, 409, "")

	delReq := httptest.NewRequest("DELETE", fmt.Sprintf("/api/v1/transactions/%v", id), nil)
	delReq.Header.Set("Authorization", "Bearer "+f.token)
	delReq.Header.Set("If-Unmodified-Since", stale)
	w := httptest.NewRecorder()
	f.r.ServeHTTP(w, delReq)
	eq(t, w.Code, 409)

	// Batch sync isolates conflict inside SAVEPOINT while applying valid ops.
	syncRes := f.request("POST", "/transactions/sync", object{
		"operations": []object{
			{"op_id": "op-dup", "action": "create", "client_key": "sync-base", "payload": object{
				"type": "expense", "amount_cents": 2000, "account_id": accID, "occurred_on": "2026-12-20", "remark": "午饭",
			}},
			{"op_id": "op-new", "action": "create", "client_key": "sync-new-1", "payload": object{
				"type": "expense", "amount_cents": 3000, "account_id": accID, "occurred_on": "2026-12-20", "remark": "晚饭",
			}},
			{"op_id": "op-conflict", "action": "update", "transaction_id": id, "base_updated_at": stale, "payload": object{
				"type": "expense", "amount_cents": 2200, "account_id": accID, "occurred_on": "2026-12-20", "remark": "过期编辑",
			}},
			{"op_id": "op-del-missing", "action": "delete", "transaction_id": 999999},
		},
	}, 200, "")
	results := syncRes["results"].([]any)
	eq(t, results[0].(object)["status"], "duplicate_ignored")
	eq(t, results[1].(object)["status"], "applied")
	eq(t, results[2].(object)["status"], "conflict")
	if results[2].(object)["server_transaction"] == nil {
		t.Fatalf("expected server_transaction on conflict: %v", results[2])
	}
	eq(t, results[3].(object)["status"], "applied")

	// Force update overrides stale base_updated_at.
	forceRes := f.request("POST", "/transactions/sync", object{
		"operations": []object{
			{"op_id": "op-force", "action": "update", "transaction_id": id, "base_updated_at": stale, "force": true, "payload": object{
				"type": "expense", "amount_cents": 2600, "account_id": accID, "occurred_on": "2026-12-20", "remark": "强制覆盖",
			}},
		},
	}, 200, "")
	eq(t, forceRes["results"].([]any)[0].(object)["status"], "applied")
	eq(t, rows(f.get("/accounts"))[0].(object)["balance_cents"], 50000-2600-3000)

	// Same-second consecutive PUT must advance updated_at and reject the previous version with 409.
	updated1 := f.request("PUT", fmt.Sprintf("/transactions/%v", id), object{
		"type": "expense", "amount_cents": 2700, "account_id": accID, "occurred_on": "2026-12-20", "remark": "连续修改1",
	}, 200, "")
	updated2 := f.request("PUT", fmt.Sprintf("/transactions/%v", id), object{
		"type": "expense", "amount_cents": 2800, "account_id": accID, "occurred_on": "2026-12-20", "remark": "连续修改2",
		"base_updated_at": updated1["updated_at"],
	}, 200, "")
	if Str(updated2["updated_at"]) == Str(updated1["updated_at"]) {
		t.Fatalf("expected updated_at to advance within same second: %v", updated2["updated_at"])
	}
	f.request("PUT", fmt.Sprintf("/transactions/%v", id), object{
		"type": "expense", "amount_cents": 2900, "account_id": accID, "occurred_on": "2026-12-20", "remark": "过期同秒修改",
		"base_updated_at": updated1["updated_at"],
	}, 409, "")

	// Duplicate op_id in one sync batch must be rejected with 400.
	f.request("POST", "/transactions/sync", object{
		"operations": []object{
			{"op_id": "dup-id", "action": "delete", "transaction_id": 999998},
			{"op_id": "dup-id", "action": "delete", "transaction_id": 999999},
		},
	}, 400, "")

	// Deleting an online-created tx cleans legacy requests so recreating with the same Idempotency-Key works.
	recreateKey := "recreate-after-del"
	created := f.request("POST", "/transactions", object{
		"type": "expense", "amount_cents": 700, "account_id": accID, "occurred_on": "2026-12-20", "remark": "可重建",
	}, 201, recreateKey)
	f.request("DELETE", fmt.Sprintf("/transactions/%v", created["id"]), nil, 200, "")
	recreated := f.request("POST", "/transactions", object{
		"type": "expense", "amount_cents": 700, "account_id": accID, "occurred_on": "2026-12-20", "remark": "可重建2",
	}, 201, recreateKey)
	if JSON(recreated["id"]) == JSON(created["id"]) {
		t.Fatalf("expected fresh row after deleting idempotency key owner, got %v", recreated["id"])
	}
}

func TestLegacyV1BackupRestoresOntoV3Schema(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	accID := f.create("/accounts", object{"name": "现金", "type": "cash", "initial_balance_cents": 5000})["id"]
	f.create("/transactions", object{
		"type": "expense", "amount_cents": 500, "account_id": accID,
		"occurred_on": "2026-12-20", "remark": "旧备份账单", "client_key": "legacy-test",
	})
	exp := f.get("/backup/export")
	// A genuine legacy backup has neither book scope nor V8 history snapshots.
	removeV8ArchiveFields(exp)
	// Strip v3 columns to simulate a historical schema_version=1 backup JSON.
	data := exp["data"].(object)
	txRows := data["transactions"].([]any)
	for _, item := range txRows {
		row := item.(object)
		delete(row, "client_key")
		delete(row, "external_ref")
		delete(row, "suspect_of_id")
	}
	raw, err := json.Marshal(exp)
	if err != nil {
		t.Fatal(err)
	}
	f.request("POST", "/backup/clear-data", object{}, 200, "")
	req := httptest.NewRequest("POST", "/api/v1/backup/restore", strings.NewReader(string(raw)))
	req.Header.Set("Authorization", "Bearer "+f.token)
	w := httptest.NewRecorder()
	f.r.ServeHTTP(w, req)
	if w.Code != 200 {
		t.Fatalf("legacy backup restore failed: %d %s", w.Code, w.Body.String())
	}
	txs := rows(f.get("/transactions?month=2026-12"))
	eq(t, len(txs), 1)
	eq(t, txs[0].(object)["remark"], "旧备份账单")
	eq(t, txs[0].(object)["client_key"], "")
	eq(t, txs[0].(object)["external_ref"], "")
	eq(t, txs[0].(object)["suspect_of_id"], nil)
}

func TestMergeRequiresBothPreviewVersions(t *testing.T) {
	allowParallel(t)
	for _, changed := range []string{"transaction", "original"} {
		t.Run(changed, func(t *testing.T) {
			f := setup(t)
			f.account("bank", 50000)
			for range 2 {
				f.create("/transactions", tx("expense", 10000, "2026-12-01"))
			}
			preview := rows(f.get("/transactions/duplicates"))[0].(object)
			dup, orig := preview["transaction"].(object), preview["original"].(object)
			path := fmt.Sprintf("/transactions/%d/resolve-duplicate", objID(dup))
			stale := object{"action": "merge", "base_updated_at": dup["updated_at"], "original_updated_at": orig["updated_at"]}
			update := tx("expense", 20000, "2026-12-01")
			update["remark"] = "另一台设备修改"
			f.request("PUT", fmt.Sprintf("/transactions/%d", objID(preview[changed].(object))), update, 200, "")
			latest := rows(f.get("/transactions/duplicates"))[0].(object)
			current := latest["transaction"].(object)["updated_at"]
			original := latest["original"].(object)["updated_at"]
			before := f.get("/transactions")
			logs := f.get("/accounts/logs")
			for _, req := range []object{
				{"action": "merge"},
				stale,
				{"action": "merge", "original_updated_at": original},
				{"action": "merge", "base_updated_at": current},
				{"action": "merge", "base_updated_at": current, "original_updated_at": " "},
				{"action": "merge", "base_updated_at": " ", "original_updated_at": original},
			} {
				f.request("POST", path, req, 409, "")
				eq(t, f.get("/transactions"), before)
				eq(t, f.get("/accounts/logs"), logs)
				eq(t, rows(f.get("/accounts"))[0].(object)["balance_cents"], 20000)
			}
			reviewed := object{"action": "merge", "base_updated_at": current, "original_updated_at": original}
			f.request("POST", path, reviewed, 200, "")
			eq(t, f.get("/transactions")["total"], 1)
			retained := latest["original"].(object)
			eq(t, rows(f.get("/transactions"))[0].(object)["amount_cents"], retained["amount_cents"])
			f.request("POST", path, reviewed, 409, "")
			eq(t, f.get("/transactions")["total"], 1)
		})
	}
}

func TestMergeRejectsRemovedOriginal(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("bank", 50000)
	orig := f.create("/transactions", tx("expense", 10000, "2026-12-01"))
	dup := f.create("/transactions", tx("expense", 10000, "2026-12-01"))
	f.request("DELETE", "/transactions/1", nil, 200, "")
	before := f.get("/transactions")
	f.request("POST", "/transactions/2/resolve-duplicate", object{
		"action": "merge", "base_updated_at": dup["updated_at"], "original_updated_at": orig["updated_at"],
	}, 409, "")
	eq(t, f.get("/transactions"), before)
	eq(t, rows(f.get("/accounts"))[0].(object)["balance_cents"], 40000)
}
