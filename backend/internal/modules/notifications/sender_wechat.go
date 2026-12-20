package notifications

import (
	"context"
	"errors"
	"fmt"
	"net/url"
	"strings"
	"time"
)

func sendWeChatBridge(ctx context.Context, cfg map[string]any, title, content string) error {
	provider := cfgStr(cfg, "bridge_provider")
	token := cfgStr(cfg, "push_token")
	switch provider {
	case "wxpusher":
		var uids []string
		for _, u := range strings.Split(cfgStr(cfg, "uid"), ",") {
			if s := strings.TrimSpace(u); s != "" {
				uids = append(uids, s)
			}
		}
		var res struct {
			Code int    `json:"code"`
			Msg  string `json:"msg"`
		}
		err := postJSON(ctx, "https://wxpusher.zjiecode.com/api/send/message", map[string]any{
			"appToken": token, "summary": title, "content": content, "contentType": 1, "uids": uids,
		}, &res)
		if err != nil {
			return err
		}
		if res.Code != 1000 {
			return fmt.Errorf("WxPusher 错误(%d): %s", res.Code, res.Msg)
		}
	case "pushplus":
		var res struct {
			Code int    `json:"code"`
			Msg  string `json:"msg"`
		}
		err := postJSON(ctx, "https://www.pushplus.plus/send", map[string]any{
			"token": token, "title": title, "content": content, "template": "markdown",
		}, &res)
		if err != nil {
			return err
		}
		if res.Code != 200 {
			return fmt.Errorf("PushPlus 错误(%d): %s", res.Code, res.Msg)
		}
	case "serverchan":
		var res struct {
			Code    int    `json:"code"`
			Message string `json:"message"`
		}
		err := postJSON(ctx, "https://sctapi.ftqq.com/"+url.PathEscape(token)+".send", map[string]any{
			"title": title, "desp": content,
		}, &res)
		if err != nil {
			return err
		}
		if res.Code != 0 {
			return fmt.Errorf("Server酱错误(%d): %s", res.Code, res.Message)
		}
	default:
		return errors.New("不支持的订阅号桥接服务")
	}
	return nil
}

func sendWeChatMP(ctx context.Context, cfg map[string]any, title, content string) error {
	if cfgStr(cfg, "mode") == "bridge" {
		return sendWeChatBridge(ctx, cfg, title, content)
	}
	q := url.Values{}
	q.Set("grant_type", "client_credential")
	q.Set("appid", cfgStr(cfg, "app_id"))
	q.Set("secret", cfgStr(cfg, "app_secret"))
	var tok struct {
		ErrCode     int    `json:"errcode"`
		ErrMsg      string `json:"errmsg"`
		AccessToken string `json:"access_token"`
	}
	if err := getJSON(ctx, "https://api.weixin.qq.com/cgi-bin/token?"+q.Encode(), &tok); err != nil {
		return err
	}
	if tok.ErrCode != 0 || tok.AccessToken == "" {
		return fmt.Errorf("公众号获取凭证失败(%d): %s", tok.ErrCode, tok.ErrMsg)
	}
	summary := content
	if r := []rune(summary); len(r) > 120 {
		summary = string(r[:120]) + "…"
	}
	payload := map[string]any{
		"touser":      cfgStr(cfg, "open_id"),
		"template_id": cfgStr(cfg, "template_id"),
		"data": map[string]any{
			"thing1": map[string]any{"value": title},
			"thing2": map[string]any{"value": summary},
			"time3":  map[string]any{"value": time.Now().Format("2006-01-02 15:04")},
		},
	}
	if jump := cfgStr(cfg, "jump_url"); jump != "" {
		payload["url"] = jump
	}
	var res struct {
		ErrCode int    `json:"errcode"`
		ErrMsg  string `json:"errmsg"`
	}
	err := postJSON(ctx, "https://api.weixin.qq.com/cgi-bin/message/template/send?access_token="+url.QueryEscape(tok.AccessToken), payload, &res)
	if err != nil {
		return err
	}
	if res.ErrCode != 0 {
		return fmt.Errorf("公众号模板发送失败(%d): %s", res.ErrCode, res.ErrMsg)
	}
	return nil
}
