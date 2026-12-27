package main

import (
	"bytes"
	"encoding/base64"
	"image"
	"image/png"
	"io"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"
)

func TestCategoryColorPropagation(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("cash", 10000)
	today := time.Now().Format(time.DateOnly)
	month := today[:7]

	// Category #1 is seeded as "餐饮" with color "orange".
	b := tx("expense", 3500, today)
	b["category_id"] = 1
	b["remark"] = "午餐"
	created := f.create("/transactions", b)
	eq(t, created["category_color"], "orange")

	// Refund should inherit parent category_color too.
	ref := tx("income", 500, today)
	ref["refund_of_id"] = created["id"]
	refunded := f.create("/transactions", ref)
	eq(t, refunded["category_color"], "orange")

	f.request("PUT", "/budgets/categories", object{"month": month, "category_id": 1, "limit_cents": 10000}, 200, "")
	bCats := f.get("/budgets?month=" + month)["categories"].([]any)
	eq(t, bCats[0].(object)["category_color"], "orange")

	aCats := rows(f.get("/analytics/categories?period=month&value=" + month + "&type=expense"))
	eq(t, aCats[0].(object)["category_color"], "orange")

	aTrend := f.get("/analytics/category-trend?category_id=1&end_month=" + month)
	eq(t, aTrend["category_color"], "orange")

	bundle := f.get("/widgets/bundle?month=" + month)
	eq(t, bundle["top_categories"].([]any)[0].(object)["category_color"], "orange")
	eq(t, bundle["recent_transactions"].([]any)[0].(object)["category_color"], "orange")

	// Ensure original 11 default categories keep IDs 1..11.
	all := rows(f.get("/categories"))
	wantIDs := map[int64]string{
		1: "餐饮", 2: "交通", 3: "购物", 4: "居住", 5: "医疗", 6: "娱乐",
		7: "教育", 8: "饮品", 9: "工资", 10: "礼金", 11: "投资",
	}
	for _, raw := range all {
		cat := raw.(object)
		id, _ := cat["id"].(interface{ Int64() (int64, error) }).Int64()
		if wantName, ok := wantIDs[id]; ok {
			eq(t, cat["name"], wantName)
		}
	}
	// First item sorted by sort_order should remain "餐饮" (sort_order=0).
	eq(t, all[0].(object)["name"], "餐饮")
}

func TestShoppingVisionPrefersVisionSlot(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	var defaultCalls, visionCalls atomic.Int32
	defSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defaultCalls.Add(1)
		w.WriteHeader(http.StatusInternalServerError)
	}))
	defer defSrv.Close()
	visSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		visionCalls.Add(1)
		_, _ = io.WriteString(w, JSON(object{"choices": []object{{"message": object{"content": `{"merchant":"测试店","occurred_on":"2026-03-03","amount_cents":500,"discount_cents":0,"items":[{"name":"苹果","quantity":1,"amount_cents":500}]}`}}}}))
	}))
	defer visSrv.Close()

	f.create("/ai/providers", object{"name": "default-text", "base_url": defSrv.URL, "model": "text-m", "allow_private_ip": true, "is_default": true, "allow_data_upload": true})
	vis := f.create("/ai/providers", object{"name": "vision-slot", "base_url": visSrv.URL, "model": "vision-m", "allow_private_ip": true, "is_vision": true, "allow_data_upload": true})

	var img bytes.Buffer
	if err := png.Encode(&img, image.NewGray(image.Rect(0, 0, 2, 2))); err != nil {
		t.Fatal(err)
	}
	// Mismatched provider (pointing at default) must be rejected with 409.
	req := object{"provider_id": 1, "base_url": defSrv.URL, "model": "text-m", "confirmed": true, "image_base64": base64.StdEncoding.EncodeToString(img.Bytes()), "mime_type": "image/png"}
	f.request("POST", "/ai/shopping", req, 409, "")

	req["provider_id"], req["base_url"], req["model"] = vis["id"], visSrv.URL, "vision-m"
	res := f.request("POST", "/ai/shopping", req, 200, "")
	eq(t, res["merchant"], "测试店")
	eq(t, defaultCalls.Load(), 0)
	eq(t, visionCalls.Load(), 1)
}
