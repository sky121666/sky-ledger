package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

type apiClient struct {
	baseURL string
	http    *http.Client
	token   string
	userID  int64
}

func newAPIClient(baseURL string) *apiClient {
	return &apiClient{
		baseURL: strings.TrimRight(baseURL, "/"),
		http: &http.Client{
			Timeout: 60 * time.Second,
			Transport: &http.Transport{
				MaxIdleConns:        128,
				MaxIdleConnsPerHost: 128,
				IdleConnTimeout:     90 * time.Second,
			},
		},
	}
}

func (c *apiClient) do(ctx context.Context, method, path, bookID string, body any, out any) (int, time.Duration, error) {
	var reader io.Reader
	if body != nil {
		raw, err := json.Marshal(body)
		if err != nil {
			return 0, 0, err
		}
		reader = bytes.NewReader(raw)
	}
	req, err := http.NewRequestWithContext(ctx, method, c.baseURL+path, reader)
	if err != nil {
		return 0, 0, err
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if c.token != "" {
		req.Header.Set("Authorization", "Bearer "+c.token)
	}
	if bookID != "" {
		req.Header.Set("X-Book-ID", bookID)
	}
	if c.userID > 0 {
		req.Header.Set("X-Expected-User", fmt.Sprintf("%d", c.userID))
	}
	start := time.Now()
	resp, err := c.http.Do(req)
	elapsed := time.Since(start)
	if err != nil {
		return 0, elapsed, err
	}
	defer resp.Body.Close()
	data, err := io.ReadAll(resp.Body)
	if err != nil {
		return resp.StatusCode, elapsed, err
	}
	if resp.StatusCode >= 400 {
		return resp.StatusCode, elapsed, fmt.Errorf("%s %s -> HTTP %d: %s", method, path, resp.StatusCode, strings.TrimSpace(string(data)))
	}
	if out != nil && len(data) > 0 {
		if err := json.Unmarshal(data, out); err != nil {
			return resp.StatusCode, elapsed, fmt.Errorf("decode %s %s: %w", method, path, err)
		}
	}
	return resp.StatusCode, elapsed, nil
}

func (c *apiClient) ensureAuth(ctx context.Context, username, password string) error {
	var status struct {
		Initialized bool `json:"initialized"`
	}
	if _, _, err := c.do(ctx, http.MethodGet, "/api/v1/auth/status", "", nil, &status); err != nil {
		return fmt.Errorf("check auth status: %w", err)
	}
	var resp struct {
		Token string `json:"token"`
		User  struct {
			ID int64 `json:"id"`
		} `json:"user"`
	}
	path := "/api/v1/auth/login"
	payload := map[string]any{
		"username":    username,
		"password":    password,
		"device_name": "bench-ledger-cli",
		"platform":    "cli",
	}
	if !status.Initialized {
		path = "/api/v1/auth/init"
		payload["brand_title"] = "sky账本-压测"
	}
	if _, _, err := c.do(ctx, http.MethodPost, path, "", payload, &resp); err != nil {
		return err
	}
	c.token = resp.Token
	c.userID = resp.User.ID
	fmt.Printf("[auth] authenticated as %s (user_id=%d, initialized=%v)\n", username, c.userID, status.Initialized)
	return nil
}

type apiAccount struct {
	ID           int64  `json:"id"`
	Name         string `json:"name"`
	Type         string `json:"type"`
	BalanceCents int64  `json:"balance_cents"`
}

type apiCategory struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
	Type string `json:"type"`
	Icon string `json:"icon"`
}

type apiBook struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Kind string `json:"kind"`
}

func (c *apiClient) listAccounts(ctx context.Context, bookID string) ([]apiAccount, error) {
	var resp struct {
		Items []apiAccount `json:"items"`
	}
	_, _, err := c.do(ctx, http.MethodGet, "/api/v1/accounts", bookID, nil, &resp)
	return resp.Items, err
}

func (c *apiClient) listCategories(ctx context.Context, bookID string) ([]apiCategory, error) {
	var resp struct {
		Items []apiCategory `json:"items"`
	}
	_, _, err := c.do(ctx, http.MethodGet, "/api/v1/categories", bookID, nil, &resp)
	return resp.Items, err
}

func (c *apiClient) listBooks(ctx context.Context) ([]apiBook, error) {
	var resp struct {
		Items []apiBook `json:"items"`
	}
	_, _, err := c.do(ctx, http.MethodGet, "/api/v1/books", "", nil, &resp)
	return resp.Items, err
}
