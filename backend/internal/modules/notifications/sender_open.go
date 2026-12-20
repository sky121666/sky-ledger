package notifications

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strconv"
	"strings"
	"time"
)

var cgnatPrefix = netip.MustParsePrefix("100.64.0.0/10")

func isBlockedIP(ip net.IP) bool {
	if ip == nil || ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() || ip.IsUnspecified() {
		return true
	}
	if addr, ok := netip.AddrFromSlice(ip); ok {
		addr = addr.Unmap()
		if cgnatPrefix.Contains(addr) {
			return true
		}
	}
	return false
}

func safeHTTPClient(blockPrivate bool) *http.Client {
	if !blockPrivate {
		return httpClient()
	}
	dialer := &net.Dialer{Timeout: 8 * time.Second}
	tr := &http.Transport{
		DialContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
			host, port, err := net.SplitHostPort(addr)
			if err != nil {
				return nil, err
			}
			ips, err := net.DefaultResolver.LookupIPAddr(ctx, host)
			if err != nil {
				return nil, err
			}
			if len(ips) == 0 {
				return nil, errors.New("域名解析失败")
			}
			var allowed net.IP
			for _, ipAddr := range ips {
				if isBlockedIP(ipAddr.IP) {
					return nil, errors.New("已拦截内网或本机地址")
				}
				if allowed == nil {
					allowed = ipAddr.IP
				}
			}
			return dialer.DialContext(ctx, network, net.JoinHostPort(allowed.String(), port))
		},
	}
	return &http.Client{
		Timeout:       10 * time.Second,
		Transport:     tr,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
}

func parseCustomHeaders(raw string) (map[string]string, error) {
	out := map[string]string{}
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return out, nil
	}
	if strings.HasPrefix(trimmed, "{") {
		var m map[string]string
		if err := json.Unmarshal([]byte(trimmed), &m); err != nil {
			return nil, errors.New("自定义请求头 JSON 格式无效")
		}
		for k, v := range m {
			k = strings.TrimSpace(k)
			if k == "" || hasCRLF(k) || hasCRLF(v) {
				return nil, errors.New("请求头含非法字符")
			}
			out[k] = v
		}
		return out, nil
	}
	for _, line := range strings.Split(trimmed, "\n") {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		k, v, ok := strings.Cut(line, ":")
		k = strings.TrimSpace(k)
		v = strings.TrimSpace(v)
		if !ok || k == "" || hasCRLF(k) || hasCRLF(v) {
			return nil, errors.New("自定义请求头需为 Key: Value 格式")
		}
		out[k] = v
	}
	return out, nil
}

func jsonEscapeInner(s string) string {
	b, err := json.Marshal(s)
	if err != nil || len(b) < 2 {
		return ""
	}
	return string(b[1 : len(b)-1])
}

func renderTemplate(tmpl, event, title, content, ts string) string {
	repl := strings.NewReplacer(
		"{{event}}", jsonEscapeInner(event),
		"{{title}}", jsonEscapeInner(title),
		"{{content}}", jsonEscapeInner(content),
		"{{timestamp}}", jsonEscapeInner(ts),
	)
	return repl.Replace(tmpl)
}

func normalizeBarkKey(raw string) (string, string) {
	raw = strings.TrimSpace(raw)
	if strings.HasPrefix(raw, "http://") || strings.HasPrefix(raw, "https://") {
		if u, err := url.Parse(raw); err == nil && u.Host != "" {
			seg := strings.Trim(u.Path, "/")
			if i := strings.IndexByte(seg, '/'); i >= 0 {
				seg = seg[:i]
			}
			if seg != "" {
				return u.Scheme + "://" + u.Host, seg
			}
		}
	}
	return "", raw
}

func sendFeishu(ctx context.Context, cfg map[string]any, title, content string) error {
	payload := map[string]any{
		"msg_type": "post",
		"content": map[string]any{
			"post": map[string]any{
				"zh_cn": map[string]any{
					"title": title,
					"content": [][]map[string]string{
						{{"tag": "text", "text": content}},
					},
				},
			},
		},
	}
	if secret := cfgStr(cfg, "secret"); secret != "" {
		ts := strconv.FormatInt(time.Now().Unix(), 10)
		mac := hmac.New(sha256.New, []byte(ts+"\n"+secret))
		payload["timestamp"] = ts
		payload["sign"] = base64.StdEncoding.EncodeToString(mac.Sum(nil))
	}
	var res struct {
		Code int    `json:"code"`
		Msg  string `json:"msg"`
	}
	if err := postJSON(ctx, cfgStr(cfg, "webhook_url"), payload, &res); err != nil {
		return err
	}
	if res.Code != 0 {
		return fmt.Errorf("飞书返回错误(%d): %s", res.Code, res.Msg)
	}
	return nil
}

func sendBark(ctx context.Context, cfg map[string]any, title, content string) error {
	server := strings.TrimRight(cfgStr(cfg, "server_url"), "/")
	inferred, key := normalizeBarkKey(cfgStr(cfg, "device_key"))
	if server == "" {
		if inferred != "" {
			server = inferred
		} else {
			server = "https://api.day.app"
		}
	}
	payload := map[string]any{
		"device_key": key,
		"title":      title,
		"body":       content,
		"group":      "sky账本",
	}
	if g := cfgStr(cfg, "group"); g != "" {
		payload["group"] = g
	}
	if s := cfgStr(cfg, "sound"); s != "" {
		payload["sound"] = s
	}
	if lv := cfgStr(cfg, "level"); lv != "" {
		payload["level"] = lv
	}
	var res struct {
		Code    int    `json:"code"`
		Message string `json:"message"`
	}
	if err := postJSON(ctx, server+"/push", payload, &res); err != nil {
		return err
	}
	if res.Code != 200 {
		return fmt.Errorf("Bark 返回错误(%d): %s", res.Code, res.Message)
	}
	return nil
}

func sendCustomWebhook(ctx context.Context, cfg map[string]any, event, title, content string) error {
	endpoint := cfgStr(cfg, "webhook_url")
	method := strings.ToUpper(cfgStr(cfg, "method"))
	if method == "" {
		method = http.MethodPost
	}
	ts := time.Now().UTC().Format(time.RFC3339)
	var bodyReader io.Reader
	if method == http.MethodGet {
		if strings.Contains(endpoint, "{{") {
			repl := strings.NewReplacer(
				"{{event}}", url.QueryEscape(event),
				"{{title}}", url.QueryEscape(title),
				"{{content}}", url.QueryEscape(content),
				"{{timestamp}}", url.QueryEscape(ts),
			)
			endpoint = repl.Replace(endpoint)
		} else if u, err := url.Parse(endpoint); err == nil {
			q := u.Query()
			q.Set("event", event)
			q.Set("title", title)
			q.Set("content", content)
			u.RawQuery = q.Encode()
			endpoint = u.String()
		}
	} else {
		tmpl := strings.TrimSpace(cfgStr(cfg, "body_template"))
		if tmpl == "" {
			raw, err := json.Marshal(map[string]any{
				"source":    "sky-ledger",
				"event":     event,
				"title":     title,
				"content":   content,
				"timestamp": ts,
			})
			if err != nil {
				return err
			}
			bodyReader = bytes.NewReader(raw)
		} else {
			bodyReader = strings.NewReader(renderTemplate(tmpl, event, title, content, ts))
		}
	}
	req, err := http.NewRequestWithContext(ctx, method, endpoint, bodyReader)
	if err != nil {
		return err
	}
	if method == http.MethodPost {
		req.Header.Set("Content-Type", "application/json")
	}
	if tok := cfgStr(cfg, "bearer_token"); tok != "" {
		req.Header.Set("Authorization", "Bearer "+tok)
	}
	if headers, err := parseCustomHeaders(cfgStr(cfg, "custom_headers")); err == nil {
		for k, v := range headers {
			req.Header.Set(k, v)
		}
	} else {
		return err
	}
	res, err := safeHTTPClient(cfgBool(cfg, "block_private_ip")).Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(res.Body, 64<<10))
	if res.StatusCode/100 != 2 {
		return fmt.Errorf("Webhook HTTP %d", res.StatusCode)
	}
	return nil
}
