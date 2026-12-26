package notifications

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"crypto/tls"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/smtp"
	"net/url"
	"strconv"
	"strings"
	"time"
)

func httpClient() *http.Client {
	return &http.Client{
		Timeout:       10 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
}

func postJSON(ctx context.Context, endpoint string, payload any, out any) error {
	raw, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(raw))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	res, err := safeHTTPClient(true).Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	body, err := io.ReadAll(io.LimitReader(res.Body, 256<<10))
	if err != nil {
		return err
	}
	if res.StatusCode/100 != 2 {
		return fmt.Errorf("HTTP %d", res.StatusCode)
	}
	if out != nil && len(bytes.TrimSpace(body)) > 0 {
		if err = json.Unmarshal(body, out); err != nil {
			return err
		}
	}
	return nil
}

func getJSON(ctx context.Context, endpoint string, out any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return err
	}
	res, err := safeHTTPClient(true).Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode/100 != 2 {
		return fmt.Errorf("HTTP %d", res.StatusCode)
	}
	return json.NewDecoder(io.LimitReader(res.Body, 256<<10)).Decode(out)
}

func sendWeCom(ctx context.Context, cfg map[string]any, title, content string) error {
	if cfgStr(cfg, "mode") == "app" {
		q := url.Values{}
		q.Set("corpid", cfgStr(cfg, "corp_id"))
		q.Set("corpsecret", cfgStr(cfg, "corp_secret"))
		var tok struct {
			ErrCode     int    `json:"errcode"`
			ErrMsg      string `json:"errmsg"`
			AccessToken string `json:"access_token"`
		}
		if err := getJSON(ctx, "https://qyapi.weixin.qq.com/cgi-bin/gettoken?"+q.Encode(), &tok); err != nil {
			return err
		}
		if tok.ErrCode != 0 || tok.AccessToken == "" {
			return fmt.Errorf("企业微信获取凭证失败(%d): %s", tok.ErrCode, tok.ErrMsg)
		}
		toUser := cfgStr(cfg, "to_user")
		if toUser == "" {
			toUser = "@all"
		}
		payload := map[string]any{
			"touser":  toUser,
			"msgtype": "text",
			"agentid": cfgInt(cfg, "agent_id", 0),
			"text":    map[string]any{"content": title + "\n" + content},
		}
		var res struct {
			ErrCode int    `json:"errcode"`
			ErrMsg  string `json:"errmsg"`
		}
		if err := postJSON(ctx, "https://qyapi.weixin.qq.com/cgi-bin/message/send?access_token="+url.QueryEscape(tok.AccessToken), payload, &res); err != nil {
			return err
		}
		if res.ErrCode != 0 {
			return fmt.Errorf("企业微信发送失败(%d): %s", res.ErrCode, res.ErrMsg)
		}
		return nil
	}

	text := "### " + title + "\n" + content
	if cfgBool(cfg, "mention_all") {
		text += "\n<@all>"
	}
	var res struct {
		ErrCode int    `json:"errcode"`
		ErrMsg  string `json:"errmsg"`
	}
	err := postJSON(ctx, cfgStr(cfg, "webhook_url"), map[string]any{
		"msgtype":  "markdown",
		"markdown": map[string]any{"content": text},
	}, &res)
	if err != nil {
		return err
	}
	if res.ErrCode != 0 {
		return fmt.Errorf("企业微信返回错误(%d): %s", res.ErrCode, res.ErrMsg)
	}
	return nil
}

func signDingTalk(rawURL, secret string, now time.Time) string {
	if secret == "" {
		return rawURL
	}
	ts := strconv.FormatInt(now.UnixMilli(), 10)
	mac := hmac.New(sha256.New, []byte(secret))
	_, _ = mac.Write([]byte(ts + "\n" + secret))
	sig := url.QueryEscape(base64.StdEncoding.EncodeToString(mac.Sum(nil)))
	sep := "&"
	if !strings.Contains(rawURL, "?") {
		sep = "?"
	}
	return rawURL + sep + "timestamp=" + ts + "&sign=" + sig
}

func sendDingTalk(ctx context.Context, cfg map[string]any, title, content string) error {
	endpoint := signDingTalk(cfgStr(cfg, "webhook_url"), cfgStr(cfg, "secret"), time.Now())
	var res struct {
		ErrCode int    `json:"errcode"`
		ErrMsg  string `json:"errmsg"`
	}
	err := postJSON(ctx, endpoint, map[string]any{
		"msgtype":  "markdown",
		"markdown": map[string]any{"title": title, "text": "### " + title + "\n\n" + content},
	}, &res)
	if err != nil {
		return err
	}
	if res.ErrCode != 0 {
		return fmt.Errorf("钉钉返回错误(%d): %s", res.ErrCode, res.ErrMsg)
	}
	return nil
}

func sendEmail(ctx context.Context, cfg map[string]any, title, content string) error {
	host := cfgStr(cfg, "smtp_host")
	port := cfgInt(cfg, "smtp_port", 465)
	user := cfgStr(cfg, "username")
	pass := cfgStr(cfg, "password")
	from := cfgStr(cfg, "from_addr")
	if from == "" {
		from = user
	}
	rawTo := cfgStr(cfg, "to_addrs")
	if hasCRLF(from) || hasCRLF(rawTo) || hasCRLF(title) {
		return errors.New("邮件头包含非法换行")
	}
	var recipients []string
	for _, part := range strings.Split(rawTo, ",") {
		if addr := strings.TrimSpace(part); addr != "" {
			recipients = append(recipients, addr)
		}
	}
	if len(recipients) == 0 {
		return errors.New("收件人为空")
	}
	addr, err := resolveDialAddr(ctx, host, strconv.Itoa(port), cfgBool(cfg, "allow_private_ip"))
	if err != nil {
		return err
	}
	dialer := &net.Dialer{Timeout: 10 * time.Second}
	var conn net.Conn
	useTLS := cfgBool(cfg, "use_tls") || port == 465
	if useTLS {
		tlsDialer := tls.Dialer{NetDialer: dialer, Config: &tls.Config{ServerName: host, MinVersion: tls.VersionTLS12}}
		conn, err = tlsDialer.DialContext(ctx, "tcp", addr)
	} else {
		conn, err = dialer.DialContext(ctx, "tcp", addr)
	}
	if err != nil {
		return err
	}
	stop := context.AfterFunc(ctx, func() { _ = conn.Close() })
	defer stop()
	deadline := time.Now().Add(10 * time.Second)
	if ctxDeadline, ok := ctx.Deadline(); ok && ctxDeadline.Before(deadline) {
		deadline = ctxDeadline
	}
	_ = conn.SetDeadline(deadline)
	client, err := smtp.NewClient(conn, host)
	if err != nil {
		_ = conn.Close()
		return err
	}
	defer func() { _ = client.Quit() }()
	if !useTLS {
		if ok, _ := client.Extension("STARTTLS"); ok {
			if err = client.StartTLS(&tls.Config{ServerName: host, MinVersion: tls.VersionTLS12}); err != nil {
				return err
			}
		}
	}
	if user != "" && pass != "" {
		if err = client.Auth(smtp.PlainAuth("", user, pass, host)); err != nil {
			return err
		}
	}
	if err = client.Mail(from); err != nil {
		return err
	}
	for _, rcpt := range recipients {
		if err = client.Rcpt(rcpt); err != nil {
			return err
		}
	}
	wc, err := client.Data()
	if err != nil {
		return err
	}
	subject := "=?UTF-8?B?" + base64.StdEncoding.EncodeToString([]byte(title)) + "?="
	msg := "From: " + from + "\r\nTo: " + strings.Join(recipients, ", ") +
		"\r\nSubject: " + subject + "\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n" + content
	if _, err = wc.Write([]byte(msg)); err != nil {
		_ = wc.Close()
		return err
	}
	return wc.Close()
}

func deliver(ctx context.Context, typ string, cfg map[string]any, event, title, content string) (int64, error) {
	start := time.Now()
	var err error
	switch typ {
	case "wecom":
		err = sendWeCom(ctx, cfg, title, content)
	case "dingtalk":
		err = sendDingTalk(ctx, cfg, title, content)
	case "feishu":
		err = sendFeishu(ctx, cfg, title, content)
	case "email":
		err = sendEmail(ctx, cfg, title, content)
	case "wechat_mp":
		err = sendWeChatMP(ctx, cfg, title, content)
	case "bark":
		err = sendBark(ctx, cfg, title, content)
	case "webhook":
		err = sendCustomWebhook(ctx, cfg, event, title, content)
	case "telegram":
		err = sendTelegram(ctx, cfg, title, content)
	default:
		err = errors.New("未知的通知通道")
	}
	if err != nil {
		return time.Since(start).Milliseconds(), errors.New(sanitizeError(err.Error(), cfg))
	}
	return time.Since(start).Milliseconds(), nil
}
