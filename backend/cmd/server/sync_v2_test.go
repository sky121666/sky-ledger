package main

import (
	"bytes"
	"encoding/json"
	"net/http/httptest"
	"testing"
)

func TestSyncBackupRestoreRotatesEpochAndMemberPermissions(t *testing.T) {
	allowParallel(t)
	f := setup(t)

	doReq := func(method, path string, body any, headers map[string]string) *httptest.ResponseRecorder {
		t.Helper()
		var buf bytes.Buffer
		if body != nil {
			if err := json.NewEncoder(&buf).Encode(body); err != nil {
				t.Fatal(err)
			}
		}
		req := httptest.NewRequest(method, "/api/v1"+path, &buf)
		if body != nil {
			req.Header.Set("Content-Type", "application/json")
		}
		for k, v := range headers {
			req.Header.Set(k, v)
		}
		w := httptest.NewRecorder()
		f.r.ServeHTTP(w, req)
		return w
	}

	// 1. Initial sync status
	st := f.get("/sync/status")
	epoch1 := Str(st["book_epoch"])
	if epoch1 == "" {
		t.Fatal("missing initial book_epoch")
	}

	// Create an account so sync_changes has at least one row.
	f.create("/accounts", object{"name": "主卡", "type": "bank", "initial_balance_cents": 1000})

	// Export backup and restore -> must rotate book_epoch and clear sync_changes.
	archive := f.get("/backup/export")
	f.request("POST", "/backup/restore", archive, 200, "")

	st2 := f.get("/sync/status")
	epoch2 := Str(st2["book_epoch"])
	if epoch2 == "" || epoch2 == epoch1 {
		t.Fatalf("expected book_epoch rotation after restore: before=%q after=%q", epoch1, epoch2)
	}
	eq(t, st2["latest_seq"], 0)

	// Pulling with old epoch -> 409 reset_required
	stalePull := f.request("GET", "/sync/pull?book_epoch="+epoch1, nil, 409, "")
	errObj := stalePull["error"].(object)
	eq(t, errObj["code"], "reset_required")

	// 2. Family book member permissions: viewer vs editor
	fb := f.create("/books", object{"name": "家庭账本", "kind": "family"})
	bookID := Str(fb["id"])
	ownerHeaders := map[string]string{"Authorization": "Bearer " + f.token, "X-Book-ID": bookID}

	famAccW := doReq("POST", "/accounts", object{"name": "家庭现金", "type": "cash"}, ownerHeaders)
	eq(t, famAccW.Code, 201)
	famAccID := Decode(famAccW.Body.String())["id"]

	invVW := doReq("POST", "/books/invites", object{"name": "观察者", "role": "viewer"}, ownerHeaders)
	eq(t, invVW.Code, 201)
	joinVW := doReq("POST", "/books/join", object{"code": Decode(invVW.Body.String())["code"]}, nil)
	eq(t, joinVW.Code, 200)
	viewerHdr := map[string]string{"Authorization": "Bearer " + Str(Decode(joinVW.Body.String())["token"])}

	invEW := doReq("POST", "/books/invites", object{"name": "记账员", "role": "editor"}, ownerHeaders)
	eq(t, invEW.Code, 201)
	joinEW := doReq("POST", "/books/join", object{"code": Decode(invEW.Body.String())["code"]}, nil)
	eq(t, joinEW.Code, 200)
	editorHdr := map[string]string{"Authorization": "Bearer " + Str(Decode(joinEW.Body.String())["token"])}

	// Viewer can GET status & pull, but cannot POST push
	vSt := doReq("GET", "/sync/status", nil, viewerHdr)
	eq(t, vSt.Code, 200)
	famEpoch := Str(Decode(vSt.Body.String())["book_epoch"])

	vPull := doReq("GET", "/sync/pull?since_seq=0", nil, viewerHdr)
	eq(t, vPull.Code, 200)

	vPush := doReq("POST", "/sync/push", object{
		"book_epoch": famEpoch, "device_id": "v1", "operations": []any{},
	}, viewerHdr)
	eq(t, vPush.Code, 403)

	// Editor can GET status & pull, and POST push create-only transactions
	eq(t, doReq("GET", "/sync/status", nil, editorHdr).Code, 200)
	eq(t, doReq("GET", "/sync/pull?since_seq=0", nil, editorHdr).Code, 200)

	eCreate := doReq("POST", "/sync/push", object{
		"book_epoch": famEpoch,
		"device_id":  "ed-1",
		"operations": []object{
			{
				"op_id": "ed-op-1", "entity_type": "transactions", "op": "upsert", "entity_id": 0,
				"client_key": "ed-ck-1",
				"payload": object{
					"type": "expense", "amount_cents": 1200, "account_id": famAccID,
					"occurred_on": "2026-12-22", "remark": "买菜",
				},
			},
		},
	}, editorHdr)
	eq(t, eCreate.Code, 200)
	eCreateRes := Decode(eCreate.Body.String())["results"].([]any)[0].(object)
	eq(t, eCreateRes["status"], "applied")
	createdTxID := eCreateRes["entity_id"]

	// Editor cannot push transaction update (entity_id > 0) or non-transaction entity
	eUpdate := doReq("POST", "/sync/push", object{
		"book_epoch": famEpoch,
		"device_id":  "ed-1",
		"operations": []object{
			{
				"op_id": "ed-op-2", "entity_type": "transactions", "op": "upsert", "entity_id": createdTxID,
				"payload": object{
					"type": "expense", "amount_cents": 1500, "account_id": famAccID,
					"occurred_on": "2026-12-22", "remark": "改金额",
				},
			},
		},
	}, editorHdr)
	eq(t, eUpdate.Code, 403)

	eAcc := doReq("POST", "/sync/push", object{
		"book_epoch": famEpoch,
		"device_id":  "ed-1",
		"operations": []object{
			{
				"op_id": "ed-op-3", "entity_type": "accounts", "op": "upsert",
				"payload": object{"name": "越权账户", "type": "cash"},
			},
		},
	}, editorHdr)
	eq(t, eAcc.Code, 403)
}
