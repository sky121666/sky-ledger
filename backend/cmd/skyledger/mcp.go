package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"strings"
)

const defaultMCPProtocolVersion = "2024-11-05"

type rpcRequest struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id,omitempty"`
	Method  string          `json:"method"`
	Params  json.RawMessage `json:"params,omitempty"`
}

type rpcResponse struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id,omitempty"`
	Result  any             `json:"result,omitempty"`
	Error   *rpcError       `json:"error,omitempty"`
}

type rpcError struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
}

type mcpTool struct {
	Name        string         `json:"name"`
	Description string         `json:"description"`
	InputSchema map[string]any `json:"inputSchema"`
}

type mcpToolCallParams struct {
	Name      string          `json:"name"`
	Arguments json.RawMessage `json:"arguments,omitempty"`
}

type mcpContent struct {
	Type string `json:"type"`
	Text string `json:"text"`
}

type mcpToolResult struct {
	Content []mcpContent `json:"content"`
	IsError bool         `json:"isError"`
}

func mcpTools() []mcpTool {
	return []mcpTool{
		{
			Name:        "ledger_summary",
			Description: "Get monthly financial summary, budget status, net worth, top categories, and recent transactions.",
			InputSchema: map[string]any{
				"type": "object",
				"properties": map[string]any{
					"month": map[string]any{"type": "string", "description": "Optional month in YYYY-MM format."},
				},
			},
		},
		{
			Name:        "ledger_accounts",
			Description: "List accounts and current net worth summary.",
			InputSchema: map[string]any{
				"type": "object",
				"properties": map[string]any{
					"include_archived": map[string]any{"type": "boolean", "description": "Include archived accounts."},
				},
			},
		},
		{
			Name:        "ledger_budgets",
			Description: "Get monthly total budget and per-category budgets.",
			InputSchema: map[string]any{
				"type": "object",
				"properties": map[string]any{
					"month": map[string]any{"type": "string", "description": "Optional month in YYYY-MM format."},
				},
			},
		},
		{
			Name:        "ledger_transactions",
			Description: "Query ledger transactions with optional date range, search text, tag, type, and limit.",
			InputSchema: map[string]any{
				"type": "object",
				"properties": map[string]any{
					"from":        map[string]any{"type": "string", "description": "Start date YYYY-MM-DD."},
					"to":          map[string]any{"type": "string", "description": "End date YYYY-MM-DD."},
					"month":       map[string]any{"type": "string", "description": "Month YYYY-MM."},
					"q":           map[string]any{"type": "string", "description": "Keyword search."},
					"tag":         map[string]any{"type": "string", "description": "Filter by tag."},
					"type":        map[string]any{"type": "string", "enum": []string{"expense", "income", "transfer"}},
					"account_id":  map[string]any{"type": "integer"},
					"category_id": map[string]any{"type": "integer"},
					"limit":       map[string]any{"type": "integer", "description": "Max items per page."},
					"page":        map[string]any{"type": "integer"},
				},
			},
		},
		{
			Name:        "ledger_analytics",
			Description: "Fetch ledger analytics: overview, trend, or yearly report.",
			InputSchema: map[string]any{
				"type":     "object",
				"required": []string{"kind"},
				"properties": map[string]any{
					"kind":  map[string]any{"type": "string", "enum": []string{"overview", "trend", "yearly"}},
					"month": map[string]any{"type": "string", "description": "Optional month YYYY-MM (for overview/trend)."},
					"year":  map[string]any{"type": "string", "description": "Optional year YYYY."},
				},
			},
		},
		{
			Name:        "ledger_books",
			Description: "List accessible ledger books and the current book ID.",
			InputSchema: map[string]any{
				"type":       "object",
				"properties": map[string]any{},
			},
		},
		{
			Name:        "ledger_ai_parse",
			Description: "Parse a natural-language expense/income/transfer note into a structured transaction draft.",
			InputSchema: map[string]any{
				"type":     "object",
				"required": []string{"text"},
				"properties": map[string]any{
					"text": map[string]any{"type": "string", "description": "Natural language transaction text."},
				},
			},
		},
		{
			Name:        "ledger_add_transaction",
			Description: "Preview or create a transaction. Defaults to dry-run (confirm=false); set confirm=true to write with an Idempotency-Key.",
			InputSchema: map[string]any{
				"type":     "object",
				"required": []string{"type", "amount_cents", "account_id"},
				"properties": map[string]any{
					"type":          map[string]any{"type": "string", "enum": []string{"expense", "income", "transfer"}},
					"amount_cents":  map[string]any{"type": "integer", "description": "Positive amount in integer cents."},
					"account_id":    map[string]any{"type": "integer", "description": "Source account ID."},
					"to_account_id": map[string]any{"type": "integer", "description": "Target account ID (required for transfer)."},
					"category_id":   map[string]any{"type": "integer", "description": "Optional category ID."},
					"note":          map[string]any{"type": "string", "description": "Optional remark/note."},
					"date":          map[string]any{"type": "string", "description": "Optional date YYYY-MM-DD (defaults to today)."},
					"tags":          map[string]any{"type": "array", "items": map[string]any{"type": "string"}},
					"confirm":       map[string]any{"type": "boolean", "default": false, "description": "Must be true to write; false returns a dry-run preview."},
				},
			},
		},
	}
}

func serveMCP(ctx context.Context, client *Client, r io.Reader, w io.Writer) error {
	scanner := bufio.NewScanner(r)
	scanner.Buffer(make([]byte, 0, 64*1024), 4*1024*1024)
	enc := json.NewEncoder(w)
	enc.SetEscapeHTML(false)

	for scanner.Scan() {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		line := bytes.TrimSpace(scanner.Bytes())
		if len(line) == 0 {
			continue
		}
		var req rpcRequest
		if err := json.Unmarshal(line, &req); err != nil {
			if err := enc.Encode(rpcResponse{
				JSONRPC: "2.0",
				Error:   &rpcError{Code: -32700, Message: "parse error: " + err.Error()},
			}); err != nil {
				return err
			}
			continue
		}
		resp := handleMCPRequest(ctx, client, req)
		if resp == nil {
			continue
		}
		if err := enc.Encode(resp); err != nil {
			return err
		}
	}
	return scanner.Err()
}

func handleMCPRequest(ctx context.Context, client *Client, req rpcRequest) *rpcResponse {
	isNotification := len(req.ID) == 0 || bytes.Equal(bytes.TrimSpace(req.ID), []byte("null"))

	switch req.Method {
	case "initialize":
		var params struct {
			ProtocolVersion string `json:"protocolVersion"`
		}
		_ = json.Unmarshal(req.Params, &params)
		version := strings.TrimSpace(params.ProtocolVersion)
		if version == "" {
			version = defaultMCPProtocolVersion
		}
		return &rpcResponse{
			JSONRPC: "2.0",
			ID:      req.ID,
			Result: map[string]any{
				"protocolVersion": version,
				"capabilities":    map[string]any{"tools": map[string]any{}},
				"serverInfo": map[string]string{
					"name":    "skyledger",
					"version": cliVersion,
				},
			},
		}
	case "notifications/initialized":
		return nil
	case "ping":
		if isNotification {
			return nil
		}
		return &rpcResponse{JSONRPC: "2.0", ID: req.ID, Result: map[string]any{}}
	case "tools/list":
		return &rpcResponse{
			JSONRPC: "2.0",
			ID:      req.ID,
			Result:  map[string]any{"tools": mcpTools()},
		}
	case "tools/call":
		var params mcpToolCallParams
		if err := json.Unmarshal(req.Params, &params); err != nil {
			return &rpcResponse{
				JSONRPC: "2.0",
				ID:      req.ID,
				Error:   &rpcError{Code: -32602, Message: "invalid params: " + err.Error()},
			}
		}
		result, rpcErr := callMCPTool(ctx, client, params.Name, params.Arguments)
		if rpcErr != nil {
			return &rpcResponse{JSONRPC: "2.0", ID: req.ID, Error: rpcErr}
		}
		return &rpcResponse{JSONRPC: "2.0", ID: req.ID, Result: result}
	default:
		if isNotification || strings.HasPrefix(req.Method, "notifications/") {
			return nil
		}
		return &rpcResponse{
			JSONRPC: "2.0",
			ID:      req.ID,
			Error:   &rpcError{Code: -32601, Message: fmt.Sprintf("method not found: %s", req.Method)},
		}
	}
}

func decodeToolArgs(raw json.RawMessage, dst any) *rpcError {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || bytes.Equal(trimmed, []byte("null")) {
		return nil
	}
	if err := json.Unmarshal(trimmed, dst); err != nil {
		return &rpcError{Code: -32602, Message: "invalid tool arguments: " + err.Error()}
	}
	return nil
}

func callMCPTool(ctx context.Context, client *Client, name string, rawArgs json.RawMessage) (*mcpToolResult, *rpcError) {
	var (
		raw json.RawMessage
		err error
	)

	switch name {
	case "ledger_summary":
		var a struct {
			Month string `json:"month"`
		}
		if rerr := decodeToolArgs(rawArgs, &a); rerr != nil {
			return nil, rerr
		}
		raw, err = client.Summary(ctx, a.Month)
	case "ledger_accounts":
		var a struct {
			IncludeArchived bool `json:"include_archived"`
		}
		if rerr := decodeToolArgs(rawArgs, &a); rerr != nil {
			return nil, rerr
		}
		raw, err = client.Accounts(ctx, a.IncludeArchived)
	case "ledger_budgets":
		var a struct {
			Month string `json:"month"`
		}
		if rerr := decodeToolArgs(rawArgs, &a); rerr != nil {
			return nil, rerr
		}
		raw, err = client.Budgets(ctx, a.Month)
	case "ledger_transactions":
		var a struct {
			From       string `json:"from"`
			To         string `json:"to"`
			Month      string `json:"month"`
			Q          string `json:"q"`
			Tag        string `json:"tag"`
			Type       string `json:"type"`
			AccountID  int64  `json:"account_id"`
			CategoryID *int64 `json:"category_id"`
			Limit      int    `json:"limit"`
			Page       int    `json:"page"`
		}
		if rerr := decodeToolArgs(rawArgs, &a); rerr != nil {
			return nil, rerr
		}
		raw, err = client.ListTransactions(ctx, TxListParams{
			From:       a.From,
			To:         a.To,
			Month:      a.Month,
			Q:          a.Q,
			Tag:        a.Tag,
			Type:       a.Type,
			AccountID:  a.AccountID,
			CategoryID: a.CategoryID,
			Limit:      a.Limit,
			Page:       a.Page,
		})
	case "ledger_analytics":
		var a struct {
			Kind  string `json:"kind"`
			Month string `json:"month"`
			Year  string `json:"year"`
		}
		if rerr := decodeToolArgs(rawArgs, &a); rerr != nil {
			return nil, rerr
		}
		raw, err = client.Analytics(ctx, a.Kind, a.Month, a.Year)
	case "ledger_books":
		raw, err = client.Books(ctx)
	case "ledger_ai_parse":
		var a struct {
			Text string `json:"text"`
		}
		if rerr := decodeToolArgs(rawArgs, &a); rerr != nil {
			return nil, rerr
		}
		raw, err = client.AIParse(ctx, a.Text)
	case "ledger_add_transaction":
		var a struct {
			Type        string   `json:"type"`
			AmountCents int64    `json:"amount_cents"`
			AccountID   int64    `json:"account_id"`
			ToAccountID *int64   `json:"to_account_id"`
			CategoryID  *int64   `json:"category_id"`
			Note        string   `json:"note"`
			Date        string   `json:"date"`
			Tags        []string `json:"tags"`
			Confirm     bool     `json:"confirm"`
		}
		if rerr := decodeToolArgs(rawArgs, &a); rerr != nil {
			return nil, rerr
		}
		raw, err = client.AddTransaction(ctx, TxAddInput{
			Type:        a.Type,
			AmountCents: a.AmountCents,
			AccountID:   a.AccountID,
			ToAccountID: a.ToAccountID,
			CategoryID:  a.CategoryID,
			OccurredOn:  a.Date,
			Remark:      a.Note,
			Tags:        a.Tags,
		}, a.Confirm)
	default:
		return nil, &rpcError{Code: -32602, Message: fmt.Sprintf("unknown tool: %s", name)}
	}

	if err != nil {
		return &mcpToolResult{
			Content: []mcpContent{{Type: "text", Text: err.Error()}},
			IsError: true,
		}, nil
	}

	var pretty bytes.Buffer
	text := string(raw)
	if json.Indent(&pretty, raw, "", "  ") == nil {
		text = pretty.String()
	}
	return &mcpToolResult{
		Content: []mcpContent{{Type: "text", Text: text}},
		IsError: false,
	}, nil
}
