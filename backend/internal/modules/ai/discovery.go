package ai

import (
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"strings"

	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"

	"github.com/gin-gonic/gin"
)

type modelDiscoveryRequest struct {
	ProviderID     int64  `json:"provider_id"`
	BaseURL        string `json:"base_url"`
	APIKey         string `json:"api_key"`
	Kind           string `json:"kind"`
	AllowPrivateIP *bool  `json:"allow_private_ip"`
}

type modelOption struct {
	ID   string `json:"id"`
	Name string `json:"name,omitempty"`
}

type modelListResponse struct {
	Data []struct {
		ID          string `json:"id"`
		Name        string `json:"name"`
		DisplayName string `json:"display_name"`
	} `json:"data"`
	Models []struct {
		ID          string `json:"id"`
		Name        string `json:"name"`
		DisplayName string `json:"display_name"`
	} `json:"models"`
}

func providerBaseURL(raw string) (*url.URL, error) {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || !httpx.In(u.Scheme, "https http") || u.Host == "" || u.User != nil {
		return nil, errs.Invalid()
	}
	u.Path = strings.TrimRight(u.Path, "/") + "/models"
	u.RawQuery = ""
	u.Fragment = ""
	return u, nil
}

func discoverModels(c *httpx.C) (any, error) {
	b, err := httpx.Bind[modelDiscoveryRequest](c)
	if err != nil || b.ProviderID < 0 {
		return nil, errs.Invalid()
	}
	var saved Provider
	if b.ProviderID > 0 {
		saved, err = get(c.Q, b.ProviderID)
		if err != nil {
			return nil, err
		}
	}
	base := strings.TrimSpace(b.BaseURL)
	if base == "" {
		base = saved.BaseURL
	}
	u, err := providerBaseURL(base)
	if err != nil {
		return nil, err
	}
	kind := strings.TrimSpace(b.Kind)
	if kind == "" {
		kind = "chat"
	}
	if kind != "chat" && kind != "all" {
		return nil, errs.Invalid()
	}
	if kind != "chat" {
		q := u.Query()
		q.Set("kind", kind)
		u.RawQuery = q.Encode()
	}
	key := b.APIKey
	if key == "" && b.ProviderID > 0 && base == saved.BaseURL {
		key = saved.APIKey
	}
	allowPrivate := saved.AllowPrivateIP
	if b.AllowPrivateIP != nil {
		allowPrivate = *b.AllowPrivateIP
	}
	req, err := http.NewRequestWithContext(c.Request.Context(), http.MethodGet, u.String(), nil)
	if err != nil {
		return nil, errs.Invalid()
	}
	if key != "" {
		req.Header.Set("Authorization", "Bearer "+key)
	}
	res, err := aiHTTPClient(allowPrivate).Do(req)
	if err != nil {
		return nil, errs.BadRequest(safeCallError(err))
	}
	defer res.Body.Close()
	if res.StatusCode == http.StatusUnauthorized || res.StatusCode == http.StatusForbidden {
		return nil, errs.BadRequest("服务商密钥无效")
	}
	if res.StatusCode/100 != 2 {
		return nil, errs.BadRequest("服务商不支持模型列表接口")
	}
	var payload modelListResponse
	if err = json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(&payload); err != nil {
		return nil, errs.BadRequest("服务商返回的模型列表无效")
	}
	items := payload.Data
	if len(items) == 0 {
		items = payload.Models
	}
	models := make([]modelOption, 0, len(items))
	seen := map[string]struct{}{}
	for _, item := range items {
		id := strings.TrimSpace(item.ID)
		if id == "" || len(id) > 256 {
			continue
		}
		if _, ok := seen[id]; ok {
			continue
		}
		name := strings.TrimSpace(item.DisplayName)
		if name == "" {
			name = strings.TrimSpace(item.Name)
		}
		models = append(models, modelOption{ID: id, Name: name})
		seen[id] = struct{}{}
		if len(models) >= 256 {
			break
		}
	}
	return gin.H{"models": models}, nil
}
