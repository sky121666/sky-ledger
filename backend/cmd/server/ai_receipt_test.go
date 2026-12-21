package main

import (
	"bytes"
	"encoding/base64"
	"image"
	"image/color"
	"image/gif"
	"image/jpeg"
	"image/png"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

const receiptPNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
const receiptKey = "sk-receipt-test-private"
const receiptPath = "/ai/quick-entry"

func makeValidPNG(t *testing.T, w, h int, level png.CompressionLevel) []byte {
	t.Helper()
	img := image.NewNRGBA(image.Rect(0, 0, w, h))
	img.SetNRGBA(0, 0, color.NRGBA{R: 120, G: 160, B: 200, A: 255})
	var buf bytes.Buffer
	enc := png.Encoder{CompressionLevel: level}
	if err := enc.Encode(&buf, img); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func makeValidJPEG(t *testing.T) []byte {
	t.Helper()
	img := image.NewNRGBA(image.Rect(0, 0, 2, 2))
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, img, &jpeg.Options{Quality: 80}); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func makeValidGIF(t *testing.T) []byte {
	t.Helper()
	img := image.NewPaletted(image.Rect(0, 0, 2, 2), color.Palette{color.Black, color.White})
	var buf bytes.Buffer
	if err := gif.Encode(&buf, img, nil); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func validWebPBytes() []byte {
	raw, err := base64.StdEncoding.DecodeString("UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=")
	if err != nil {
		panic(err)
	}
	return raw
}

func TestAIReceiptInvalidImages(t *testing.T) {
	f := setup(t)
	svg := base64.StdEncoding.EncodeToString([]byte("<svg/>"))
	fakePNG := make([]byte, 128)
	copy(fakePNG, "\x89PNG\r\n\x1a\n")
	fakeWebP := make([]byte, 24)
	copy(fakeWebP, "RIFF\x10\x00\x00\x00WEBP")
	tooLargePNG := makeValidPNG(t, 1050, 1050, png.NoCompression)
	if len(tooLargePNG) <= 4<<20 {
		t.Fatalf("expected >4 MiB PNG, got %d", len(tooLargePNG))
	}
	for _, b := range []object{
		{"mime_type": "image/svg+xml", "image_base64": svg},
		{"mime_type": "image/png", "image_base64": svg},
		{"image_base64": "data:image/svg+xml;base64," + receiptPNG},
		{"image_base64": "bad!"},
		{"image_base64": base64.StdEncoding.EncodeToString(fakePNG)},
		{"image_base64": base64.StdEncoding.EncodeToString(fakeWebP)},
		{"image_base64": "UklGRhIAAABXRUJQVlA4TAUAAAAvAAAAAAA=", "mime_type": "image/webp"},
		{"image_base64": base64.StdEncoding.EncodeToString(tooLargePNG)},
	} {
		f.request("POST", receiptPath, b, 400, "")
	}
	nearLimitPNG := makeValidPNG(t, 1000, 960, png.NoCompression)
	if len(nearLimitPNG) > 4<<20 {
		t.Fatalf("expected <=4 MiB PNG, got %d", len(nearLimitPNG))
	}
	for _, b := range []object{
		{"image_base64": base64.StdEncoding.EncodeToString(nearLimitPNG), "mime_type": "image/png"},
		{"image_base64": base64.StdEncoding.EncodeToString(makeValidJPEG(t)), "mime_type": "image/jpeg"},
		{"image_base64": base64.StdEncoding.EncodeToString(makeValidGIF(t)), "mime_type": "image/gif"},
		{"image_base64": base64.StdEncoding.EncodeToString(validWebPBytes()), "mime_type": "image/webp"},
	} {
		f.request("POST", receiptPath, b, 200, "")
	}
}

func receiptProvider(t *testing.T, f *fixture, upload bool, respond func(string) (int, string)) {
	stubPublicDNS(t)
	f.create("/ai/providers", object{"name": "receipt", "model": "vision", "base_url": "https://example.invalid/v1", "api_key": receiptKey, "is_default": true, "allow_data_upload": upload})
	old := http.DefaultTransport
	t.Cleanup(func() { http.DefaultTransport = old })
	http.DefaultTransport = transport(func(r *http.Request) (*http.Response, error) {
		if !upload {
			t.Fatal("upload disabled")
		}
		eq(t, r.URL.Path, "/v1/chat/completions")
		body, err := io.ReadAll(r.Body)
		if err != nil {
			t.Fatal(err)
		}
		status, content := respond(string(body))
		data := JSON(object{"choices": []object{{"message": object{"content": content}}}})
		return &http.Response{StatusCode: status, Body: io.NopCloser(strings.NewReader(data))}, nil
	})
}

func TestAIReceiptFallback(t *testing.T) {
	for _, tc := range []struct {
		name   string
		status int
		want   string
	}{
		{"missing", 0, "未配置默认 AI 服务商"},
		{"disabled", 0, "已阻止发送小票图片"},
		{"unsupported", 400, "可能不支持图片识别"},
		{"unauthorized", 401, "服务商密钥无效"},
		{"invalid", 200, "未能从小票中识别出有效金额"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := setup(t)
			if tc.name != "missing" {
				receiptProvider(t, f, tc.name != "disabled", func(string) (int, string) {
					if tc.status == 200 {
						return 200, `{"type":"expense","amount_cents":0}`
					}
					return tc.status, "api_key=" + receiptKey
				})
			}
			res := f.request("POST", receiptPath, object{"image_base64": receiptPNG, "text": "早餐12元"}, 200, "")
			eq(t, res["source"], "local")
			eq(t, res["draft"].(object)["amount_cents"], 1200)
			if !strings.Contains(Str(res["message"]), tc.want) || strings.Contains(JSON(res), receiptKey) || strings.Contains(JSON(res), "api_key") {
				t.Fatal(res)
			}
		})
	}
}

func TestAIReceiptVision(t *testing.T) {
	f := setup(t)
	cat := rows(f.get("/categories?type=expense"))[0].(object)
	acc := f.create("/accounts", object{"name": "微信余额", "type": "cash", "initial_balance_cents": 0})
	f.account("bank", 0)
	f.request("PUT", "/accounts/2", object{"is_archived": true}, 200, "")
	f.create("/tags", object{"name": "周末采购"})
	receiptProvider(t, f, true, func(body string) (int, string) {
		for _, want := range []string{"image_url", "data:image/png;base64," + receiptPNG, "实付金额", Str(cat["name"]), "微信余额", "周末采购"} {
			if !strings.Contains(body, want) {
				t.Fatalf("missing %s", want)
			}
		}
		if strings.Contains(body, "bank") {
			t.Fatal("archived account in prompt")
		}
		return 200, "<think>{}</think>\n```json\n" + JSON(object{
			"type": "expense", "amount_yuan": "¥32.50", "remark": "山姆会员店 · 牛肉卷", "category_id": cat["id"], "account_id": 2, "account_name": "微信余额", "tags": []string{" 牛肉 ", "牛肉", "", "采购"},
		}) + "\n```"
	})
	res := f.request("POST", receiptPath, object{"image_base64": "data:image/png;base64,\n" + receiptPNG, "mime_type": "IMAGE/PNG; charset=binary"}, 200, "")
	eq(t, res["source"], "ai")
	if _, ok := res["message"]; ok {
		t.Fatal(res)
	}
	d := res["draft"].(object)
	for k, want := range (object{"amount_cents": 3250, "occurred_on": time.Now().Format(time.DateOnly), "remark": "山姆会员店 · 牛肉卷", "suggested_category_id": cat["id"], "suggested_category_name": cat["name"], "suggested_account_id": acc["id"], "suggested_account_name": "微信余额", "suggested_tags": []string{"牛肉", "采购"}}) {
		eq(t, d[k], want)
	}
}

func TestWebhookAccountNameBeatsAISuggestion(t *testing.T) {
	f := setup(t)
	wx := f.create("/accounts", object{"name": "微信余额", "type": "cash", "initial_balance_cents": 0})
	cmb := f.create("/accounts", object{"name": "招行卡", "type": "bank", "initial_balance_cents": 0})
	tok := f.create("/webhooks/tokens", object{"name": "shortcut", "default_account_id": wx["id"]})
	secret := Str(tok["token"])
	receiptProvider(t, f, true, func(string) (int, string) {
		return 200, JSON(object{
			"type": "expense", "amount_cents": 1800, "occurred_on": "2026-12-21",
			"remark": "咖啡", "account_id": wx["id"],
		})
	})

	callWebhook := func(body object) object {
		t.Helper()
		req := httptest.NewRequest("POST", "/api/v1/webhooks/quick-record", strings.NewReader(JSON(body)))
		req.Header.Set("Authorization", "Bearer "+secret)
		req.RemoteAddr = "10.0.0.12:12345"
		w := httptest.NewRecorder()
		f.r.ServeHTTP(w, req)
		if w.Code != 201 {
			t.Fatalf("webhook got %d want 201: %s", w.Code, w.Body.String())
		}
		return Decode(w.Body.String())
	}

	explicit := callWebhook(object{"text": "咖啡18元", "account_name": "招行卡"})
	eq(t, explicit["source"], "ai")
	eq(t, explicit["transaction"].(object)["account_id"], cmb["id"])

	suggested := callWebhook(object{"text": "咖啡18元"})
	eq(t, suggested["source"], "ai")
	eq(t, suggested["transaction"].(object)["account_id"], wx["id"])
}

func TestAIReceiptJPEGAliases(t *testing.T) {
	f := setup(t)
	encoded := base64.StdEncoding.EncodeToString(makeValidJPEG(t))
	receiptProvider(t, f, true, func(body string) (int, string) {
		if !strings.Contains(body, "data:image/jpeg;base64,"+encoded) {
			t.Fatal("missing canonical JPEG")
		}
		return 200, `{"type":"expense","amount_cents":1200}`
	})
	for _, mime := range []string{"image/jpg", "image/pjpeg"} {
		for _, b := range []object{{"mime_type": mime, "image_base64": encoded}, {"image_base64": "data:" + mime + ";base64," + encoded}} {
			eq(t, f.request("POST", receiptPath, b, 200, "")["source"], "ai")
		}
		f.request("POST", receiptPath, object{"mime_type": mime, "image_base64": receiptPNG}, 400, "")
		f.request("POST", receiptPath, object{"image_base64": "data:" + mime + ";base64," + receiptPNG}, 400, "")
	}
}
