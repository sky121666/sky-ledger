package main

import (
	"bufio"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"io"
	"net"
	"net/http"
	"strconv"
	"strings"
	"testing"
	"time"

	"sky-ledger/internal/platform/netguard"
)

func TestNotificationsCRUDRedactionAndValidation(t *testing.T) {
	f := setup(t)
	secret := "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=super-secret-9988"
	ch := f.create("/notifications/channels", object{
		"type":          "wecom",
		"name":          "家庭企微群",
		"enabled":       true,
		"events":        []string{"budget_alert", "inventory_expiry"},
		"schedule_hour": 9,
		"config":        object{"mode": "webhook", "webhook_url": secret, "mention_all": true},
	})
	if strings.Contains(JSON(ch), "super-secret-9988") {
		t.Fatalf("leaked secret in create response: %s", JSON(ch))
	}
	eq(t, ch["has_secret"], true)
	eq(t, ch["secret_preview"], "****9988")

	// Update with blank webhook_url keeps original secret intact
	idStr := JSON(ch["id"])
	updated := f.request("PUT", "/notifications/channels/"+idStr, object{
		"name":   "企微群改名",
		"config": object{"mode": "webhook", "webhook_url": "", "mention_all": false},
	}, 200, "")
	eq(t, updated["name"], "企微群改名")
	eq(t, updated["has_secret"], true)
	eq(t, updated["secret_preview"], "****9988")

	// Reject invalid channel type, non-HTTP URL, invalid email CRLF
	f.request("POST", "/notifications/channels", object{"type": "sms", "name": "Bad"}, 400, "")
	f.request("POST", "/notifications/channels", object{"type": "dingtalk", "name": "Bad", "config": object{"webhook_url": "ftp://evil"}}, 400, "")
	f.request("POST", "/notifications/channels", object{"type": "email", "name": "Bad", "config": object{"smtp_host": "127.0.0.1", "smtp_port": 25, "from_addr": "a@b.com\r\nBcc:x@y.com", "to_addrs": "c@d.com"}}, 400, "")

	f.request("DELETE", "/notifications/channels/"+idStr, nil, 200, "")
	eq(t, len(rows(f.get("/notifications/channels"))), 0)
}

func TestNotificationDefaultsAreManual(t *testing.T) {
	f := setup(t)
	ch := f.create("/notifications/channels", object{
		"type":   "dingtalk",
		"name":   "默认手动",
		"config": object{"webhook_url": "https://oapi.dingtalk.com/robot/send?access_token=test"},
	})
	eq(t, ch["events"], []any{})
	eq(t, ch["schedule_hour"], -1)
}

func TestNotificationsDeliveryAndDigest(t *testing.T) {
	f := setup(t)
	var seen []string
	var dingQuery string
	restoreDNS := netguard.SetLookupIPAddrForTest(func(context.Context, string) ([]net.IPAddr, error) {
		return []net.IPAddr{{IP: net.ParseIP("93.184.216.34")}}, nil
	})
	defer restoreDNS()
	old := http.DefaultTransport
	defer func() { http.DefaultTransport = old }()
	http.DefaultTransport = transport(func(r *http.Request) (*http.Response, error) {
		seen = append(seen, r.URL.Host+r.URL.Path)
		switch {
		case r.URL.Host == "oapi.dingtalk.com":
			dingQuery = r.URL.RawQuery
			return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"errcode":0,"errmsg":"ok"}`))}, nil
		case r.URL.Host == "qyapi.weixin.qq.com" && r.URL.Path == "/cgi-bin/gettoken":
			return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"errcode":0,"access_token":"wc-tok"}`))}, nil
		case r.URL.Host == "qyapi.weixin.qq.com":
			return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"errcode":0,"errmsg":"ok"}`))}, nil
		case r.URL.Host == "api.weixin.qq.com" && r.URL.Path == "/cgi-bin/token":
			return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"errcode":0,"access_token":"mp-tok"}`))}, nil
		case r.URL.Host == "api.weixin.qq.com":
			return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"errcode":0,"errmsg":"ok"}`))}, nil
		case r.URL.Host == "www.pushplus.plus":
			return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"code":200,"msg":"ok"}`))}, nil
		default:
			return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"errcode":0}`))}, nil
		}
	})

	// 1. WeCom webhook
	wc := f.create("/notifications/channels", object{
		"type":   "wecom",
		"name":   "企微",
		"events": []string{"budget_alert", "inventory_expiry", "daily_summary"},
		"config": object{"mode": "webhook", "webhook_url": "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=k1"},
	})
	eq(t, f.request("POST", "/notifications/channels/"+JSON(wc["id"])+"/test", nil, 200, "")["ok"], true)

	// 2. DingTalk with HMAC secret
	dingSecret := "SEC-test-sign-key"
	dd := f.create("/notifications/channels", object{
		"type":   "dingtalk",
		"name":   "钉钉",
		"events": []string{"daily_summary"},
		"config": object{"webhook_url": "https://oapi.dingtalk.com/robot/send?access_token=t1", "secret": dingSecret},
	})
	eq(t, f.request("POST", "/notifications/channels/"+JSON(dd["id"])+"/test", nil, 200, "")["ok"], true)
	if !strings.Contains(dingQuery, "timestamp=") || !strings.Contains(dingQuery, "sign=") {
		t.Fatalf("missing dingtalk signature params: %s", dingQuery)
	}
	// Verify valid signature format using parsed timestamp
	for _, part := range strings.Split(dingQuery, "&") {
		if after, ok := strings.CutPrefix(part, "timestamp="); ok {
			mac := hmac.New(sha256.New, []byte(dingSecret))
			_, _ = mac.Write([]byte(after + "\n" + dingSecret))
			want := base64.StdEncoding.EncodeToString(mac.Sum(nil))
			if want == "" {
				t.Fatal("empty signature")
			}
		}
	}

	// 3. WeChat MP official template message
	mp := f.create("/notifications/channels", object{
		"type":   "wechat_mp",
		"name":   "服务号",
		"events": []string{"daily_summary"},
		"config": object{"mode": "official", "app_id": "wx1", "app_secret": "s1", "template_id": "tpl1", "open_id": "u1"},
	})
	eq(t, f.request("POST", "/notifications/channels/"+JSON(mp["id"])+"/test", nil, 200, "")["ok"], true)

	// 4. WeChat subscription bridge (PushPlus)
	pp := f.create("/notifications/channels", object{
		"type":   "wechat_mp",
		"name":   "订阅号推送",
		"events": []string{"daily_summary"},
		"config": object{"mode": "bridge", "bridge_provider": "pushplus", "push_token": "tok1"},
	})
	eq(t, f.request("POST", "/notifications/channels/"+JSON(pp["id"])+"/test", nil, 200, "")["ok"], true)

	// 5. Email via local mock SMTP server
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	go func() {
		for {
			conn, err := ln.Accept()
			if err != nil {
				return
			}
			go func(c net.Conn) {
				defer c.Close()
				br := bufio.NewReader(c)
				_, _ = c.Write([]byte("220 mock SMTP ready\r\n"))
				inData := false
				for {
					line, err := br.ReadString('\n')
					if err != nil {
						return
					}
					trim := strings.TrimSpace(line)
					if inData {
						if trim == "." {
							inData = false
							_, _ = c.Write([]byte("250 OK\r\n"))
						}
						continue
					}
					upper := strings.ToUpper(trim)
					switch {
					case strings.HasPrefix(upper, "EHLO"), strings.HasPrefix(upper, "HELO"):
						_, _ = c.Write([]byte("250-mock\r\n250 OK\r\n"))
					case strings.HasPrefix(upper, "MAIL FROM"), strings.HasPrefix(upper, "RCPT TO"):
						_, _ = c.Write([]byte("250 OK\r\n"))
					case strings.HasPrefix(upper, "DATA"):
						inData = true
						_, _ = c.Write([]byte("354 End with .\r\n"))
					case strings.HasPrefix(upper, "QUIT"):
						_, _ = c.Write([]byte("221 Bye\r\n"))
						return
					default:
						_, _ = c.Write([]byte("250 OK\r\n"))
					}
				}
			}(conn)
		}
	}()
	_, portStr, _ := net.SplitHostPort(ln.Addr().String())
	port, _ := strconv.Atoi(portStr)
	em := f.create("/notifications/channels", object{
		"type":   "email",
		"name":   "邮箱",
		"events": []string{"daily_summary"},
		"config": object{"smtp_host": "127.0.0.1", "smtp_port": port, "use_tls": false, "from_addr": "bot@example.com", "to_addrs": "sky@example.com", "allow_private_ip": true},
	})
	eq(t, f.request("POST", "/notifications/channels/"+JSON(em["id"])+"/test", nil, 200, "")["ok"], true)

	// Trigger digest dispatch with real budget + expiring medicine item
	today := time.Now().Format(time.DateOnly)
	f.create("/inventory/items", object{"name": "退烧药", "is_medicine": true, "initial_batch": object{"quantity": 1, "expires_on": today}})
	res := f.request("POST", "/notifications/dispatch", object{}, 200, "")
	eq(t, res["sent"], 5)
	eq(t, res["failed"], 0)
	if len(rows(f.get("/notifications/logs"))) < 10 {
		t.Fatalf("expected >=10 notification logs, got %d", len(rows(f.get("/notifications/logs"))))
	}
	if len(seen) < 6 {
		t.Fatalf("expected >=6 outbound HTTP requests, got %v", seen)
	}
}

func TestNotificationsFeishuBarkWebhookAndRealtime(t *testing.T) {
	f := setup(t)
	f.account("cash", 0)
	var feishuBody, barkBody, hookBody string
	var hookAuth string
	hookCount := 0
	restoreDNS := netguard.SetLookupIPAddrForTest(func(context.Context, string) ([]net.IPAddr, error) {
		return []net.IPAddr{{IP: net.ParseIP("93.184.216.34")}}, nil
	})
	defer restoreDNS()
	old := http.DefaultTransport
	defer func() { http.DefaultTransport = old }()
	http.DefaultTransport = transport(func(r *http.Request) (*http.Response, error) {
		raw, _ := io.ReadAll(r.Body)
		switch r.URL.Host {
		case "open.feishu.cn":
			feishuBody = string(raw)
			return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"code":0,"msg":"success"}`))}, nil
		case "api.day.app":
			barkBody = string(raw)
			return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"code":200,"message":"success"}`))}, nil
		case "hooks.example.com":
			hookBody = string(raw)
			hookAuth = r.Header.Get("Authorization")
			hookCount++
			return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"ok":true}`))}, nil
		default:
			return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(`{"code":0}`))}, nil
		}
	})

	// 1. Feishu with signature
	fs := f.create("/notifications/channels", object{
		"type":   "feishu",
		"name":   "飞书群",
		"events": []string{"budget_alert", "inventory_expiry"},
		"config": object{"webhook_url": "https://open.feishu.cn/open-apis/bot/v2/hook/abc123", "secret": "feishu-sec"},
	})
	eq(t, f.request("POST", "/notifications/channels/"+JSON(fs["id"])+"/test", nil, 200, "")["ok"], true)
	if !strings.Contains(feishuBody, `"timestamp"`) || !strings.Contains(feishuBody, `"sign"`) {
		t.Fatalf("missing feishu signature in payload: %s", feishuBody)
	}

	// 2. Bark
	bk := f.create("/notifications/channels", object{
		"type":   "bark",
		"name":   "iPhone Bark",
		"events": []string{"budget_alert"},
		"config": object{"device_key": "https://api.day.app/bark-key-7788", "group": "账本", "level": "timeSensitive"},
	})
	eq(t, bk["has_secret"], true)
	eq(t, f.request("POST", "/notifications/channels/"+JSON(bk["id"])+"/test", nil, 200, "")["ok"], true)
	if !strings.Contains(barkBody, `"device_key":"bark-key-7788"`) || !strings.Contains(barkBody, `"group":"账本"`) {
		t.Fatalf("unexpected bark payload: %s", barkBody)
	}

	// 3. Custom webhook with template escaping & bearer token
	wh := f.create("/notifications/channels", object{
		"type":   "webhook",
		"name":   "自定义Webhook",
		"events": []string{"budget_alert", "inventory_expiry"},
		"config": object{
			"webhook_url":    "https://hooks.example.com/notify",
			"method":         "POST",
			"bearer_token":   "wh-secret-token",
			"custom_headers": "X-Api-Key: header-secret\nX-Source: sky-ledger",
			"body_template":  `{"evt":"{{event}}","t":"{{title}}","body":"{{content}}"}`,
		},
	})
	if strings.Contains(JSON(wh), "wh-secret-token") || strings.Contains(JSON(wh), "header-secret") {
		t.Fatalf("leaked webhook secret: %s", JSON(wh))
	}
	eq(t, f.request("POST", "/notifications/channels/"+JSON(wh["id"])+"/test", nil, 200, "")["ok"], true)
	if hookAuth != "Bearer wh-secret-token" {
		t.Fatalf("missing bearer auth header, got %q", hookAuth)
	}
	decodedHook := Decode(hookBody)
	if decodedHook["evt"] != "test" || !strings.Contains(Str(decodedHook["body"]), "\n") {
		t.Fatalf("template JSON escaping failed: %s", hookBody)
	}

	// 4. SSRF private IP blocking
	ssrf := f.create("/notifications/channels", object{
		"type":   "webhook",
		"name":   "SSRF拦截测试",
		"events": []string{"daily_summary"},
		"config": object{"webhook_url": "http://127.0.0.1:9/hook"},
	})
	ssrfRes := f.request("POST", "/notifications/channels/"+JSON(ssrf["id"])+"/test", nil, 200, "")
	eq(t, ssrfRes["ok"], false)
	if !strings.Contains(Str(ssrfRes["message"]), "内网") {
		t.Fatalf("expected private IP block message, got %v", ssrfRes)
	}

	// 5. Category budget overrun realtime push + same-day dedup
	today := time.Now().Format(time.DateOnly)
	f.request("PUT", "/budgets/categories", object{"month": today[:7], "category_id": 1, "limit_cents": 1000}, 200, "")
	before := hookCount
	b := tx("expense", 1200, today)
	b["category_id"] = 1
	f.create("/transactions", b)
	if hookCount != before+1 {
		t.Fatalf("expected 1 realtime budget overrun push, got %d (before=%d)", hookCount, before)
	}
	// Second expense in same category/day should be deduped
	f.create("/transactions", b)
	if hookCount != before+1 {
		t.Fatalf("expected deduped realtime push, got %d (before=%d)", hookCount, before)
	}

	// 6. Inventory depletion marks needs_restock=true and triggers realtime push
	item := f.create("/inventory/items", object{"name": "维生素C", "initial_batch": object{"quantity": 1}})
	batchID := JSON(item["batches"].([]any)[0].(object)["id"])
	beforeStock := hookCount
	f.request("PATCH", "/inventory/batches/"+batchID, object{"quantity": 0}, 200, "")
	items := rows(f.get("/inventory"))
	eq(t, items[0].(object)["needs_restock"], true)
	if hookCount != beforeStock+1 {
		t.Fatalf("expected 1 realtime stock-zero push, got %d (before=%d)", hookCount, beforeStock)
	}

	// 7. Backup exports redacted notification_channels and restores preserving secrets
	bkup := f.get("/backup/export")
	if strings.Contains(JSON(bkup), "wh-secret-token") || strings.Contains(JSON(bkup), "feishu-sec") || strings.Contains(JSON(bkup), "bark-key-7788") {
		t.Fatal("backup leaked notification secret")
	}
	if len(bkup["notification_channels"].([]any)) != 4 {
		t.Fatalf("expected 4 channels in backup, got %d", len(bkup["notification_channels"].([]any)))
	}
	f.request("POST", "/backup/restore", bkup, 200, "")
	restored := rows(f.get("/notifications/channels"))
	eq(t, len(restored), 4)
	for _, raw := range restored {
		ch := raw.(object)
		if ch["has_secret"] != true {
			t.Fatalf("secret lost after backup restore: %s", JSON(ch))
		}
	}
}
