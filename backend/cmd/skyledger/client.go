package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

const bookHeader = "X-Book-ID"

// Client communicates with a sky-PersonalLedger /api/v1 server.
type Client struct {
	BaseURL string
	Token   string
	Book    string
	HTTP    *http.Client
	Now     func() time.Time
}

// APIError represents an HTTP error returned by the ledger server.
type APIError struct {
	Status  int    `json:"status"`
	Code    string `json:"code,omitempty"`
	Message string `json:"message"`
}

func (e *APIError) Error() string {
	if e.Code != "" {
		return fmt.Sprintf("HTTP %d (%s): %s", e.Status, e.Code, e.Message)
	}
	return fmt.Sprintf("HTTP %d: %s", e.Status, e.Message)
}

type loginResponse struct {
	Token string          `json:"token"`
	User  json.RawMessage `json:"user"`
}

// TxListParams filters GET /api/v1/transactions.
type TxListParams struct {
	From       string
	To         string
	Month      string
	Q          string
	Tag        string
	Type       string
	AccountID  int64
	CategoryID *int64
	Limit      int
	Page       int
}

// TxAddInput defines parameters for creating a transaction.
type TxAddInput struct {
	Type        string   `json:"type"`
	AmountCents int64    `json:"amount_cents"`
	AccountID   int64    `json:"account_id"`
	ToAccountID *int64   `json:"to_account_id,omitempty"`
	CategoryID  *int64   `json:"category_id,omitempty"`
	OccurredOn  string   `json:"occurred_on"`
	Remark      string   `json:"remark,omitempty"`
	Tags        []string `json:"tags,omitempty"`
}

func newClient(cfg Config, httpClient *http.Client) *Client {
	if httpClient == nil {
		httpClient = &http.Client{Timeout: 30 * time.Second}
	}
	return &Client{
		BaseURL: normalizeURL(cfg.URL),
		Token:   strings.TrimSpace(cfg.Token),
		Book:    strings.TrimSpace(cfg.Book),
		HTTP:    httpClient,
		Now:     time.Now,
	}
}

func (c *Client) now() time.Time {
	if c.Now != nil {
		return c.Now()
	}
	return time.Now()
}

func (c *Client) do(ctx context.Context, method, path string, query url.Values, body any, headers map[string]string, skipAuth bool) (json.RawMessage, error) {
	if c.BaseURL == "" {
		return nil, errors.New("server URL is not configured (set SKYLEDGER_URL or run `skyledger auth login`)")
	}
	fullURL := c.BaseURL + "/api/v1" + path
	if len(query) > 0 {
		fullURL += "?" + query.Encode()
	}

	var bodyReader io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			return nil, fmt.Errorf("encode request body: %w", err)
		}
		bodyReader = bytes.NewReader(b)
	}

	req, err := http.NewRequestWithContext(ctx, method, fullURL, bodyReader)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "application/json")
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if !skipAuth {
		if c.Token != "" {
			req.Header.Set("Authorization", "Bearer "+c.Token)
		}
		if c.Book != "" {
			req.Header.Set(bookHeader, c.Book)
		}
	}
	for k, v := range headers {
		if strings.TrimSpace(v) != "" {
			req.Header.Set(k, v)
		}
	}

	httpClient := c.HTTP
	if httpClient == nil {
		httpClient = &http.Client{Timeout: 30 * time.Second}
	}
	resp, err := httpClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	raw, err := io.ReadAll(io.LimitReader(resp.Body, 16<<20))
	if err != nil {
		return nil, err
	}
	if resp.StatusCode >= 400 {
		return nil, parseAPIError(resp.StatusCode, raw)
	}
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 {
		return json.RawMessage(`{}`), nil
	}
	if !json.Valid(trimmed) {
		return nil, fmt.Errorf("server returned non-JSON response (HTTP %d)", resp.StatusCode)
	}
	return json.RawMessage(trimmed), nil
}

func parseAPIError(status int, raw []byte) *APIError {
	var envelope struct {
		Error struct {
			Code    string `json:"code"`
			Message string `json:"message"`
		} `json:"error"`
	}
	if json.Unmarshal(raw, &envelope) == nil && (envelope.Error.Message != "" || envelope.Error.Code != "") {
		msg := envelope.Error.Message
		if msg == "" {
			msg = http.StatusText(status)
		}
		return &APIError{Status: status, Code: envelope.Error.Code, Message: msg}
	}
	msg := strings.TrimSpace(string(raw))
	if msg == "" {
		msg = http.StatusText(status)
	}
	return &APIError{Status: status, Message: msg}
}

func generateIdempotencyKey() (string, error) {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", err
	}
	return "skyledger-" + hex.EncodeToString(b[:]), nil
}

func (c *Client) Login(ctx context.Context, username, password string) (loginResponse, error) {
	if strings.TrimSpace(username) == "" || password == "" {
		return loginResponse{}, errors.New("username and password are required")
	}
	payload := map[string]string{
		"username":    strings.TrimSpace(username),
		"password":    password,
		"device_name": "skyledger-cli",
		"platform":    "cli",
	}
	raw, err := c.do(ctx, http.MethodPost, "/auth/login", nil, payload, nil, true)
	if err != nil {
		return loginResponse{}, err
	}
	var out loginResponse
	if err := json.Unmarshal(raw, &out); err != nil {
		return loginResponse{}, fmt.Errorf("decode login response: %w", err)
	}
	if out.Token == "" {
		return loginResponse{}, errors.New("login response missing token")
	}
	return out, nil
}

func (c *Client) AuthStatus(ctx context.Context) (json.RawMessage, error) {
	return c.do(ctx, http.MethodGet, "/auth/status", nil, nil, nil, false)
}

func (c *Client) Summary(ctx context.Context, month string) (json.RawMessage, error) {
	q := url.Values{}
	if month = strings.TrimSpace(month); month != "" {
		q.Set("month", month)
	}
	return c.do(ctx, http.MethodGet, "/widgets/bundle", q, nil, nil, false)
}

func (c *Client) Accounts(ctx context.Context, includeArchived bool) (json.RawMessage, error) {
	q := url.Values{}
	if includeArchived {
		q.Set("include_archived", "true")
	}
	return c.do(ctx, http.MethodGet, "/accounts", q, nil, nil, false)
}

func (c *Client) Categories(ctx context.Context, typ string) (json.RawMessage, error) {
	q := url.Values{}
	if typ = strings.TrimSpace(typ); typ != "" {
		if typ != "expense" && typ != "income" {
			return nil, fmt.Errorf("invalid category type %q (expected expense or income)", typ)
		}
		q.Set("type", typ)
	}
	return c.do(ctx, http.MethodGet, "/categories", q, nil, nil, false)
}

func (c *Client) Budgets(ctx context.Context, month string) (json.RawMessage, error) {
	q := url.Values{}
	if month = strings.TrimSpace(month); month != "" {
		q.Set("month", month)
	}
	return c.do(ctx, http.MethodGet, "/budgets", q, nil, nil, false)
}

func (c *Client) Books(ctx context.Context) (json.RawMessage, error) {
	return c.do(ctx, http.MethodGet, "/books", nil, nil, nil, false)
}

func (c *Client) ListTransactions(ctx context.Context, p TxListParams) (json.RawMessage, error) {
	q := url.Values{}
	if v := strings.TrimSpace(p.From); v != "" {
		q.Set("start", v)
	}
	if v := strings.TrimSpace(p.To); v != "" {
		q.Set("end", v)
	}
	if v := strings.TrimSpace(p.Month); v != "" {
		q.Set("month", v)
	}
	if v := strings.TrimSpace(p.Q); v != "" {
		q.Set("q", v)
	}
	if v := strings.TrimSpace(p.Tag); v != "" {
		q.Set("tag", v)
	}
	if v := strings.TrimSpace(p.Type); v != "" {
		q.Set("type", v)
	}
	if p.AccountID > 0 {
		q.Set("account_id", strconv.FormatInt(p.AccountID, 10))
	}
	if p.CategoryID != nil {
		q.Set("category_id", strconv.FormatInt(*p.CategoryID, 10))
	}
	if p.Limit > 0 {
		q.Set("page_size", strconv.Itoa(p.Limit))
	}
	if p.Page > 0 {
		q.Set("page", strconv.Itoa(p.Page))
	}
	return c.do(ctx, http.MethodGet, "/transactions", q, nil, nil, false)
}

func (c *Client) Analytics(ctx context.Context, kind, month, year string) (json.RawMessage, error) {
	kind = strings.TrimSpace(kind)
	month = strings.TrimSpace(month)
	year = strings.TrimSpace(year)
	q := url.Values{}

	switch kind {
	case "overview", "trend":
		if month != "" && year != "" {
			return nil, errors.New("specify either --month or --year, not both")
		}
		if year != "" {
			q.Set("period", "year")
			q.Set("value", year)
		} else if month != "" {
			q.Set("period", "month")
			q.Set("value", month)
		}
		return c.do(ctx, http.MethodGet, "/analytics/"+kind, q, nil, nil, false)
	case "yearly":
		if year != "" {
			q.Set("year", year)
		}
		return c.do(ctx, http.MethodGet, "/analytics/yearly", q, nil, nil, false)
	default:
		return nil, fmt.Errorf("unsupported analytics kind %q (expected overview, trend, or yearly)", kind)
	}
}

func (c *Client) AIParse(ctx context.Context, text string) (json.RawMessage, error) {
	text = strings.TrimSpace(text)
	if text == "" {
		return nil, errors.New("text is required for ai parse")
	}
	return c.do(ctx, http.MethodPost, "/ai/quick-entry", nil, map[string]string{"text": text}, nil, false)
}

func (c *Client) AddTransaction(ctx context.Context, in TxAddInput, confirm bool) (json.RawMessage, error) {
	in.Type = strings.TrimSpace(in.Type)
	switch in.Type {
	case "expense", "income", "transfer":
	default:
		return nil, fmt.Errorf("invalid type %q (expected expense, income, or transfer)", in.Type)
	}
	if in.AmountCents <= 0 {
		return nil, errors.New("amount_cents must be a positive integer")
	}
	if in.AccountID <= 0 {
		return nil, errors.New("account_id must be a positive integer")
	}
	if in.Type == "transfer" {
		if in.ToAccountID == nil || *in.ToAccountID <= 0 {
			return nil, errors.New("to_account_id is required for transfer transactions")
		}
		if *in.ToAccountID == in.AccountID {
			return nil, errors.New("to_account_id must differ from account_id")
		}
		in.CategoryID = nil
	} else {
		in.ToAccountID = nil
	}

	in.OccurredOn = strings.TrimSpace(in.OccurredOn)
	if in.OccurredOn == "" {
		in.OccurredOn = c.now().Format("2006-01-02")
	} else if _, err := time.Parse("2006-01-02", in.OccurredOn); err != nil {
		return nil, fmt.Errorf("invalid date %q (expected YYYY-MM-DD)", in.OccurredOn)
	}

	if !confirm {
		preview := map[string]any{
			"dry_run":   true,
			"confirmed": false,
			"method":    http.MethodPost,
			"path":      "/api/v1/transactions",
			"payload":   in,
		}
		if c.Book != "" {
			preview["book"] = c.Book
		}
		raw, err := json.Marshal(preview)
		return json.RawMessage(raw), err
	}

	idemKey, err := generateIdempotencyKey()
	if err != nil {
		return nil, fmt.Errorf("generate idempotency key: %w", err)
	}
	txRaw, err := c.do(ctx, http.MethodPost, "/transactions", nil, in, map[string]string{
		"Idempotency-Key": idemKey,
	}, false)
	if err != nil {
		return nil, err
	}
	result := map[string]any{
		"dry_run":         false,
		"confirmed":       true,
		"idempotency_key": idemKey,
		"transaction":     txRaw,
	}
	raw, err := json.Marshal(result)
	return json.RawMessage(raw), err
}
