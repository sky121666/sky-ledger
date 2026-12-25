package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"fmt"
	"image"
	"image/color"
	"image/draw"
	"image/jpeg"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
)

// Exercise the real JPEG decoder, both vision routes and the reviewed receipt
// write. The loopback provider returns fixed content, without performing OCR.
func TestMobileReceiptLocalRoundTrip(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("cash", 10000)
	img := image.NewGray(image.Rect(0, 0, 720, 1440))
	draw.Draw(img, img.Bounds(), image.White, image.Point{}, draw.Src)
	for y := 100; y < 1300; y += 100 {
		draw.Draw(img, image.Rect(60, y, 640, y+10), image.NewUniform(color.Gray{Y: 40}), image.Point{}, draw.Src)
	}
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, img, &jpeg.Options{Quality: 84}); err != nil {
		t.Fatal(err)
	}
	encoded := base64.StdEncoding.EncodeToString(buf.Bytes())
	digest := fmt.Sprintf("%x", sha256.Sum256(buf.Bytes()))
	var calls atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, err := io.ReadAll(r.Body)
		if err != nil || r.Method != "POST" || r.URL.Path != "/v1/chat/completions" ||
			!bytes.Contains(body, []byte("data:image/jpeg;base64,"+encoded)) {
			t.Error("expected original synthetic JPEG via chat completions")
		}
		var draft object
		switch calls.Add(1) {
		case 1:
			http.Error(w, "temporary-failure-fixture", http.StatusServiceUnavailable)
			return
		case 2:
			draft = object{"type": "expense", "amount_yuan": "18.50", "remark": "模拟门店"}
		case 3:
			draft = object{"merchant": "模拟门店", "occurred_on": "2026-12-22",
				"amount_cents": 1850, "discount_cents": 150, "image_sha256": "untrusted",
				"items": []object{{"name": "样品", "unit": "件", "quantity": 2, "amount_cents": 2000}}}
		default:
			t.Error("unexpected extra upload")
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		_, _ = io.WriteString(w, JSON(object{"choices": []object{{"message": object{"content": JSON(draft)}}}}))
	}))
	defer upstream.Close()
	base := upstream.URL + "/v1"
	provider := f.create("/ai/providers", object{"name": "本地替身", "model": "fixture", "base_url": base, "api_key": "test-only",
		"allow_private_ip": true, "is_default": true, "allow_data_upload": true})
	photo := object{"image_base64": encoded, "mime_type": "image/pjpeg"}
	failure := f.request("POST", receiptPath, photo, 200, "")
	eq(t, failure["source"], "local")
	if Str(failure["message"]) == "" || strings.Contains(JSON(failure), "temporary-failure-fixture") {
		t.Fatal("expected a safe retry diagnostic")
	}
	retry := f.request("POST", receiptPath, photo, 200, "")
	eq(t, retry["source"], "ai")
	eq(t, retry["draft"].(object)["amount_cents"], 1850)
	consent := object{"confirmed": true, "provider_id": provider["id"], "base_url": base, "model": "fixture",
		"image_base64": encoded, "mime_type": "image/jpg"}
	receipt := f.request("POST", "/ai/shopping", consent, 200, "")
	eq(t, receipt["image_sha256"], digest)
	eq(t, receipt["amount_cents"], 1850)
	eq(t, f.get("/transactions")["total"], 0)
	eq(t, f.get(shopPath)["total"], 0)
	eq(t, rows(f.get("/accounts"))[0].(object)["balance_cents"], 10000)

	// Review the draft, correct a one-cent discount and confirm exactly once.
	receipt["account_id"] = 1
	receipt["discount_cents"] = 151
	receipt["amount_cents"] = 1849
	item := rows(receipt)[0].(object)
	delete(item, "category_name")
	item["category_id"] = 1
	item["stock"] = false
	for _, replayed := range []bool{false, true} {
		saved := f.request("POST", shopPath, receipt, 201, "mobile-receipt")
		eq(t, saved["replayed"], replayed)
	}
	history := f.get(shopPath)
	eq(t, history["total"], 1)
	eq(t, rows(history)[0].(object)["receipt"].(object)["image_sha256"], digest)
	eq(t, f.get("/transactions")["total"], 1)
	eq(t, rows(f.get("/accounts"))[0].(object)["balance_cents"], 8151)
	eq(t, calls.Load(), 3)
	if strings.Contains(JSON(history), encoded) || strings.Contains(JSON(f.get("/backup/export")), encoded) {
		t.Fatal("receipt photo appeared in history or exported ledger")
	}
}
