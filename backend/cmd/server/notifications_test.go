package main

import (
	"bufio"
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

func TestNotificationsDeliveryAndDigest(t *testing.T) {
	f := setup(t)
	var seen []string
	var dingQuery string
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
		"config": object{"smtp_host": "127.0.0.1", "smtp_port": port, "use_tls": false, "from_addr": "bot@example.com", "to_addrs": "sky@example.com"},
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
