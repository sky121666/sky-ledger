package ai

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"strings"
	"time"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/httpx"

	"github.com/gin-gonic/gin"
)

const (
	probeTimeout      = 20 * time.Second
	quickTextTimeout  = 20 * time.Second
	quickImageTimeout = 30 * time.Second
	classifyTimeout   = 45 * time.Second
)

type catOption struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
	Type string `json:"type"`
}

// ParseQuickInput runs local regex parsing and optionally enhances with the default AI provider.
func ParseQuickInput(c *httpx.C, b quick) (string, Draft, error) {
	source, d, _, _, err := parseQuickAll(c, b, nil)
	return source, d, err
}

func parseQuickAll(c *httpx.C, b quick, usedProvider *int64) (string, Draft, []Draft, string, error) {
	if err := validateQuickImage(&b); err != nil {
		return "local", Draft{}, nil, "", err
	}
	var localDrafts []Draft
	var d Draft
	var err error
	if b.ImageBase64 == "" {
		localDrafts, err = LocalMulti(c, b.Text)
		if err != nil {
			return "local", Draft{}, nil, "", err
		}
	}
	if len(localDrafts) >= 2 {
		d = localDrafts[0]
	} else {
		d, err = Local(c, b.Text)
		if err != nil {
			return "local", d, nil, "", err
		}
	}
	image := b.ImageBase64 != ""
	fallback := func(msg string) (string, Draft, []Draft, string, error) {
		return "local", d, localDrafts, msg, nil
	}
	enabled, err := isAIEnabled(c.Q)
	if err != nil {
		return "local", d, localDrafts, "", err
	}
	if !enabled {
		if image {
			return fallback("AI 功能已关闭")
		}
		return fallback("")
	}
	r, found, err := selectProvider(c.Q, image)
	if err != nil {
		return "local", d, localDrafts, "", err
	}
	if !found {
		if image {
			return fallback("未配置默认 AI 服务商或视觉模型，请前往「设置 → AI 设置」配置")
		}
		return fallback("未配置默认 AI 服务商，已使用本地解析")
	}
	if !r.AllowDataUpload {
		if image {
			return fallback("当前 AI 服务商未开启「允许上传数据」，已阻止发送小票图片并回退本地解析")
		}
		return fallback("当前 AI 服务商未开启「允许上传数据」，已回退本地解析")
	}
	if decryptProvider(c.Q, &r) != nil {
		return fallback("无法读取 AI 服务商密钥，请重新配置")
	}
	cats, err := db.Select[catOption](c.Q, "select id,name,type from categories order by sort_order,id")
	if err != nil {
		return fallback("无法读取账本分类")
	}
	accs, err := db.Select[accOption](c.Q, "select id,name,type from accounts where is_archived=0 order by id")
	if err != nil {
		return fallback("无法读取账本账户")
	}
	items, err := db.Select[struct {
		Name string `json:"name"`
	}](c.Q, "select name from tags order by id desc limit 30")
	if err != nil {
		return fallback("无法读取账本标签")
	}
	tags := make([]string, 0, len(items))
	for _, item := range items {
		tags = append(tags, item.Name)
	}
	timeout := quickTextTimeout
	if image {
		timeout = quickImageTimeout
	}
	prompt := buildQuickPrompt(c.Today(), b.Text, image, cats, accs, tags)
	if usedProvider != nil {
		*usedProvider = r.ID
	}
	raw, msg, ok := callWithTimeout(c, r, b, prompt, timeout)
	if !ok {
		return fallback(msg)
	}
	aiDrafts, ok := applyAIDrafts(raw, d, cats, accs, c.Today(), image)
	if !ok || len(aiDrafts) == 0 {
		return fallback("AI 未能从小票中识别出有效金额，请更换清晰图片或补充文字说明")
	}
	if len(aiDrafts) >= 2 {
		return "ai", aiDrafts[0], aiDrafts, "", nil
	}
	return "ai", aiDrafts[0], nil, "", nil
}

// ParseQuickText parses natural language quick-entry text without an image attachment.
func ParseQuickText(c *httpx.C, text string) (string, Draft, error) {
	return ParseQuickInput(c, quick{Text: text})
}

// ParseQuickTextForWrite also identifies the provider contacted, so callers
// can recheck upload permission in the write transaction after a slow request.
func ParseQuickTextForWrite(c *httpx.C, text string) (string, Draft, int64, error) {
	source, draft, providerID, _, err := ParseQuickInputForWrite(c, text, "", "")
	return source, draft, providerID, err
}

// ParseQuickInputForWrite parses text and/or a receipt screenshot for write paths
// (such as iOS Shortcuts webhooks), returning the contacted provider ID and any
// fallback diagnostic message.
func ParseQuickInputForWrite(c *httpx.C, text, imageBase64, mimeType string) (string, Draft, int64, string, error) {
	var providerID int64
	source, draft, _, msg, err := parseQuickAll(c, quick{
		Text:        text,
		ImageBase64: imageBase64,
		MimeType:    mimeType,
	}, &providerID)
	return source, draft, providerID, msg, err
}

func safeCallError(err error) string {
	if strings.Contains(err.Error(), "被拦截") {
		return "服务商地址被拦截，请开启允许访问本机或内网地址"
	}
	var netErr net.Error
	if errors.Is(err, context.DeadlineExceeded) || (errors.As(err, &netErr) && netErr.Timeout()) {
		return "请求 AI 服务商超时"
	}
	return "无法连接 AI 服务商"
}

func callWithTimeout(c *httpx.C, r Provider, b quick, text string, timeout time.Duration) (string, string, bool) {
	base := strings.TrimRight(r.BaseURL, "/")
	var input any = text
	if img := b.ImageBase64; img != "" {
		mime := b.MimeType
		if mime == "" {
			mime = "image/jpeg"
		}
		input = []gin.H{{"type": "text", "text": text}, {"type": "image_url", "image_url": gin.H{"url": "data:" + mime + ";base64," + img}}}
	}
	body := gin.H{"model": r.Model, "messages": []gin.H{{"role": "user", "content": input}}}
	raw, e := json.Marshal(body)
	if e != nil {
		return "", "AI 服务商请求构造失败", false
	}
	req, e := http.NewRequestWithContext(c.Request.Context(), "POST", base+"/chat/completions", bytes.NewReader(raw))
	if e != nil {
		return "", "AI 服务商地址无效", false
	}
	req.Header.Set("Content-Type", "application/json")
	key := r.APIKey
	if key != "" {
		req.Header.Set("Authorization", "Bearer "+key)
	}
	res, e := aiHTTPClientWithTimeout(r.AllowPrivateIP, timeout).Do(req)
	if e != nil {
		return "", safeCallError(e), false
	}
	defer res.Body.Close()
	switch res.StatusCode {
	case http.StatusBadRequest:
		if b.ImageBase64 != "" {
			return "", "当前 AI 模型可能不支持图片识别或请求参数被拒，请切换支持视觉的模型", false
		}
	case http.StatusUnauthorized, http.StatusForbidden:
		return "", "服务商密钥无效", false
	case http.StatusNotFound:
		return "", "模型或服务地址不存在", false
	case http.StatusTooManyRequests:
		return "", "服务商请求限流，请稍后重试", false
	}
	if res.StatusCode/100 != 2 {
		return "", "AI 服务商返回异常", false
	}
	var data struct {
		Choices []struct {
			Message struct {
				Content any `json:"content"`
			} `json:"message"`
		} `json:"choices"`
	}
	if json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(&data) != nil || len(data.Choices) == 0 {
		return "", "AI 服务商未返回有效内容", false
	}
	s := extractMessageContent(data.Choices[0].Message.Content)
	if strings.TrimSpace(s) == "" || (key != "" && strings.Contains(s, key)) {
		return "", "AI 服务商未返回有效内容", false
	}
	return s, "", true
}
