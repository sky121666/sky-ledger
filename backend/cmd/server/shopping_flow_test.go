package main

import (
	"bytes"
	"encoding/base64"
	"image"
	"image/png"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
)

const shopPath = "/inventory/shopping"

func shoppingPayload() object {
	return Decode(`{"account_id":1,"occurred_on":"2026-03-02","merchant":"模拟超市","amount_cents":900,"discount_cents":101,
		"items":[{"name":"苹果","quantity":1.25,"unit":"斤","category_id":1,"amount_cents":301,"stock":true},
		{"name":"纸巾","quantity":2,"unit":"包","category_id":3,"amount_cents":500,"stock":true,"expires_on":"2027-01-03"},
		{"name":"糖","quantity":1,"category_id":1,"amount_cents":200}]}`)
}

func TestShoppingRollbackSplitAndReplay(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("cash", 10000)
	f.create("/inventory/items", object{"name": "卫生纸", "unit": "包", "needs_restock": true})
	b := shoppingPayload()
	paper := rows(b)[1].(object)
	// Invalid destination on the second batch must roll back a new product,
	// both splits, the transaction, account effects and the reserved key.
	paper["item_id"] = 9876
	f.request("POST", shopPath, b, 409, "order")
	eq(t, len(rows(f.get("/inventory"))), 1)
	eq(t, f.get("/transactions")["total"], 0)
	eq(t, f.get("/accounts/logs")["total"], 0)
	eq(t, rows(f.get("/accounts"))[0].(object)["balance_cents"], 10000)
	eq(t, f.get(shopPath)["total"], 0)
	paper["item_id"] = 1
	paper["unit"] = "盒"
	f.request("POST", shopPath, b, 409, "order")
	paper["unit"] = "包"
	res := f.request("POST", shopPath, b, 201, "order")
	eq(t, res["replayed"], false)
	eq(t, res["stock_count"], 2)
	splits := []object{{"category_id": 1, "amount_cents": 450}, {"category_id": 3, "amount_cents": 450}}
	eq(t, res["allocations"], splits)
	eq(t, rows(f.get("/transactions/"+JSON(res["transaction_id"])+"/splits")), splits)
	eq(t, f.request("POST", shopPath, b, 201, "order")["replayed"], true)
	paper["stock"] = false
	delete(paper, "item_id")
	delete(paper, "expires_on")
	f.request("POST", shopPath, b, 409, "order")
	eq(t, f.get("/transactions")["total"], 1)
	checkFlowBalance(f, 9100, 1)
	items := rows(f.get("/inventory"))
	eq(t, len(items), 2)
	eq(t, items[0].(object)["total_quantity"], 1.25)
	eq(t, items[1].(object)["total_quantity"], 2)
	eq(t, items[1].(object)["needs_restock"], false)
	eq(t, items[1].(object)["earliest_expiry"], "2027-01-03")
	eq(t, len(rows(rows(f.get(shopPath))[0].(object)["receipt"].(object))), 3)
}

func TestShoppingConcurrentImageAndBackup(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("bank", 2000)
	b := shoppingPayload()
	b["image_sha256"] = strings.Repeat("a", 64)
	var wg sync.WaitGroup
	var results []*httptest.ResponseRecorder
	start := make(chan struct{})
	for _, key := range []string{"tab-1", "tab-1", "tab-2"} {
		r := httptest.NewRequest("POST", "/api/v1"+shopPath, strings.NewReader(JSON(b)))
		r.Header.Set("Authorization", "Bearer "+f.token)
		r.Header.Set("Idempotency-Key", key)
		w := httptest.NewRecorder()
		results = append(results, w)
		wg.Go(func() { <-start; f.r.ServeHTTP(w, r) })
	}
	close(start)
	wg.Wait()
	winners := 0
	for _, w := range results {
		if w.Code != 201 {
			t.Fatal(w.Code, w.Body.String())
		}
		if Decode(w.Body.String())["replayed"] == false {
			winners++
		}
	}
	eq(t, winners, 1)
	checkFlowBalance(f, 1100, 1)
	snap := f.get("/backup/export")
	f.request("POST", "/backup/clear-data", object{}, 200, "")
	eq(t, f.get(shopPath)["total"], 0)
	f.request("POST", "/backup/restore", snap, 200, "")
	eq(t, f.request("POST", shopPath, b, 201, "tab-3")["replayed"], true)
	eq(t, len(rows(f.get("/inventory"))), 2)
	raw := snap["data"].(object)["shopping_receipts"].([]any)[0].(object)
	broken := Decode(Str(raw["receipt_json"]))
	broken["discount_cents"] = 100
	raw["receipt_json"] = JSON(broken)
	f.request("POST", "/backup/restore", snap, 400, "")
	eq(t, f.get(shopPath)["total"], 1)
	b["merchant"] = "另一商户"
	f.request("POST", shopPath, b, 409, "other-key")
}

func TestShoppingManualGuardsAndDeletion(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("wallet", 2000)
	b := shoppingPayload()
	f.request("POST", shopPath, b, 400, "")
	for _, patch := range []object{{"amount_cents": 899}, {"discount_cents": -1}, {"items": []any{}}, {"image_sha256": "bad"}, {"account_id": 0}} {
		bad := shoppingPayload()
		for k, v := range patch {
			bad[k] = v
		}
		f.request("POST", shopPath, bad, 400, "s")
	}
	for k, v := range (object{"name": " ", "quantity": 1.0001, "amount_cents": -1, "category_id": 9, "expires_on": "2026-02-29"}) {
		bad := shoppingPayload()
		rows(bad)[0].(object)[k] = v
		f.request("POST", shopPath, bad, 400, "s")
	}
	rows(b)[1].(object)["category_id"] = 1
	r := f.request("POST", shopPath, b, 201, "s")
	id := JSON(r["transaction_id"])
	eq(t, len(rows(f.get("/transactions/"+id+"/splits"))), 0)
	f.request("DELETE", "/transactions/"+id, nil, 200, "")
	f.request("POST", shopPath, b, 409, "s")
	eq(t, rows(f.get(shopPath))[0].(object)["active"], false)
	eq(t, len(rows(f.get("/inventory"))), 2)
	f.request("POST", "/backup/restore", f.get("/backup/export"), 200, "")
	f.request("POST", shopPath, b, 409, "s")
}

func TestShoppingVisionConsentAndPrivacy(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.create("/accounts", object{"name": "私有账户", "type": "cash"})
	f.create("/inventory/items", object{"name": "私有库存"})
	f.create("/categories", object{"name": "私有分类", "type": "expense"})
	var calls atomic.Int32
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		n := calls.Add(1)
		raw, _ := io.ReadAll(r.Body)
		if r.Header.Get("Authorization") != "Bearer mocksecret" || r.URL.Path != "/chat/completions" ||
			!bytes.Contains(raw, []byte("data:image/png;base64,")) || bytes.Contains(raw, []byte("私有")) {
			t.Error("unexpected provider request")
		}
		content := `{"merchant":"模拟商店","occurred_on":"2026-03-03","amount_cents":500,"discount_cents":25,"items":[{"name":"A","quantity":1.2,"amount_cents":25,"stock":true,"category_id":9},{"name":"B","quantity":2,"amount_cents":500}]}`
		if n == 2 {
			content = "mocksecret"
		}
		if n == 3 {
			content = `{"items":[{"name":"bad","quantity":-1,"amount_cents":10}]}`
		}
		_, _ = io.WriteString(w, JSON(object{"choices": []object{{"message": object{"content": content}}}}))
	}))
	defer s.Close()
	provider := object{"name": "假服务", "base_url": s.URL, "model": "fake", "api_key": "mocksecret", "allow_private_ip": true, "is_default": true}
	f.create("/ai/providers", provider)
	var img bytes.Buffer
	if err := png.Encode(&img, image.NewGray(image.Rect(0, 0, 2, 2))); err != nil {
		t.Fatal(err)
	}
	b := object{"provider_id": 1, "base_url": s.URL, "model": "fake", "image_base64": base64.StdEncoding.EncodeToString(img.Bytes()), "mime_type": "image/png"}
	const path = "/ai/shopping"
	f.request("POST", path, b, 403, "")
	b["confirmed"] = true
	f.request("POST", path, b, 403, "")
	f.request("PUT", "/ai/providers/1", object{"allow_data_upload": true}, 200, "")
	b["model"] = "replaced"
	f.request("POST", path, b, 409, "")
	b["model"] = "fake"
	b["mime_type"] = "image/jpeg"
	f.request("POST", path, b, 400, "")
	b["mime_type"] = "image/png"
	eq(t, calls.Load(), 0)
	r := f.request("POST", path, b, 200, "")
	eq(t, len(rows(r)), 2)
	eq(t, rows(r)[0].(object)["quantity"], 1.2)
	eq(t, len(Str(r["image_sha256"])), 64)
	for _, forbidden := range []string{"mocksecret", "stock", "category_id", "image_base64"} {
		if strings.Contains(JSON(r), forbidden) {
			t.Error("unsafe draft field", forbidden)
		}
	}
	for range 2 {
		res := f.request("POST", path, b, 400, "")
		if strings.Contains(JSON(res), "mocksecret") {
			t.Error("leaked provider key")
		}
	}
	eq(t, calls.Load(), 3)
	eq(t, f.get(shopPath)["total"], 0)
	eq(t, f.get("/transactions")["total"], 0)
}
