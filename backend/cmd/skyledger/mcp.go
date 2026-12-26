package main

import (
	"bytes"
	"context"
	"encoding/json"
	"io"

	"sky-ledger/internal/platform/buildinfo"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

type nopWriteCloser struct {
	io.Writer
}

func (nopWriteCloser) Close() error { return nil }

type summaryArgs struct {
	Month string `json:"month,omitempty" jsonschema:"Optional month in YYYY-MM format."`
}

type accountsArgs struct {
	IncludeArchived bool `json:"include_archived,omitempty" jsonschema:"Include archived accounts."`
}

type budgetsArgs struct {
	Month string `json:"month,omitempty" jsonschema:"Optional month in YYYY-MM format."`
}

type transactionsArgs struct {
	From       string `json:"from,omitempty" jsonschema:"Start date YYYY-MM-DD."`
	To         string `json:"to,omitempty" jsonschema:"End date YYYY-MM-DD."`
	Month      string `json:"month,omitempty" jsonschema:"Month YYYY-MM."`
	Q          string `json:"q,omitempty" jsonschema:"Keyword search."`
	Tag        string `json:"tag,omitempty" jsonschema:"Filter by tag."`
	Type       string `json:"type,omitempty" jsonschema:"Transaction type: expense, income, or transfer."`
	AccountID  int64  `json:"account_id,omitempty" jsonschema:"Filter by account ID."`
	CategoryID *int64 `json:"category_id,omitempty" jsonschema:"Filter by category ID."`
	Limit      int    `json:"limit,omitempty" jsonschema:"Max items per page."`
	Page       int    `json:"page,omitempty" jsonschema:"Page number."`
}

type analyticsArgs struct {
	Kind  string `json:"kind" jsonschema:"Analytics report kind: overview, trend, or yearly."`
	Month string `json:"month,omitempty" jsonschema:"Optional month YYYY-MM (for overview/trend)."`
	Year  string `json:"year,omitempty" jsonschema:"Optional year YYYY."`
}

type emptyArgs struct{}

type aiParseArgs struct {
	Text string `json:"text" jsonschema:"Natural language transaction text."`
}

type addTxArgs struct {
	Type        string   `json:"type" jsonschema:"Transaction type: expense, income, or transfer."`
	AmountCents int64    `json:"amount_cents" jsonschema:"Positive amount in integer cents."`
	AccountID   int64    `json:"account_id" jsonschema:"Source account ID."`
	ToAccountID *int64   `json:"to_account_id,omitempty" jsonschema:"Target account ID (required for transfer)."`
	CategoryID  *int64   `json:"category_id,omitempty" jsonschema:"Optional category ID."`
	Note        string   `json:"note,omitempty" jsonschema:"Optional remark/note."`
	Date        string   `json:"date,omitempty" jsonschema:"Optional date YYYY-MM-DD (defaults to today)."`
	Tags        []string `json:"tags,omitempty" jsonschema:"Optional transaction tags."`
	Confirm     bool     `json:"confirm,omitempty" jsonschema:"Must be true to write; false returns a dry-run preview."`
}

func jsonTextResult(raw json.RawMessage, err error) (*mcp.CallToolResult, any, error) {
	if err != nil {
		return nil, nil, err
	}
	var pretty bytes.Buffer
	text := string(raw)
	if json.Indent(&pretty, raw, "", "  ") == nil {
		text = pretty.String()
	}
	return &mcp.CallToolResult{
		Content: []mcp.Content{&mcp.TextContent{Text: text}},
	}, nil, nil
}

func newMCPServer(client *Client) *mcp.Server {
	s := mcp.NewServer(&mcp.Implementation{
		Name:    "skyledger",
		Version: buildinfo.Current().Version,
	}, nil)

	mcp.AddTool(s, &mcp.Tool{
		Name:        "ledger_summary",
		Description: "Get monthly financial summary, budget status, net worth, top categories, and recent transactions.",
	}, func(ctx context.Context, _ *mcp.CallToolRequest, a summaryArgs) (*mcp.CallToolResult, any, error) {
		raw, err := client.Summary(ctx, a.Month)
		return jsonTextResult(raw, err)
	})

	mcp.AddTool(s, &mcp.Tool{
		Name:        "ledger_accounts",
		Description: "List accounts and current net worth summary.",
	}, func(ctx context.Context, _ *mcp.CallToolRequest, a accountsArgs) (*mcp.CallToolResult, any, error) {
		raw, err := client.Accounts(ctx, a.IncludeArchived)
		return jsonTextResult(raw, err)
	})

	mcp.AddTool(s, &mcp.Tool{
		Name:        "ledger_budgets",
		Description: "Get monthly total budget and per-category budgets.",
	}, func(ctx context.Context, _ *mcp.CallToolRequest, a budgetsArgs) (*mcp.CallToolResult, any, error) {
		raw, err := client.Budgets(ctx, a.Month)
		return jsonTextResult(raw, err)
	})

	mcp.AddTool(s, &mcp.Tool{
		Name:        "ledger_transactions",
		Description: "Query ledger transactions with optional date range, search text, tag, type, and limit.",
	}, func(ctx context.Context, _ *mcp.CallToolRequest, a transactionsArgs) (*mcp.CallToolResult, any, error) {
		raw, err := client.ListTransactions(ctx, TxListParams{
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
		return jsonTextResult(raw, err)
	})

	mcp.AddTool(s, &mcp.Tool{
		Name:        "ledger_analytics",
		Description: "Fetch ledger analytics: overview, trend, or yearly report.",
	}, func(ctx context.Context, _ *mcp.CallToolRequest, a analyticsArgs) (*mcp.CallToolResult, any, error) {
		raw, err := client.Analytics(ctx, a.Kind, a.Month, a.Year)
		return jsonTextResult(raw, err)
	})

	mcp.AddTool(s, &mcp.Tool{
		Name:        "ledger_books",
		Description: "List accessible ledger books and the current book ID.",
	}, func(ctx context.Context, _ *mcp.CallToolRequest, _ emptyArgs) (*mcp.CallToolResult, any, error) {
		raw, err := client.Books(ctx)
		return jsonTextResult(raw, err)
	})

	mcp.AddTool(s, &mcp.Tool{
		Name:        "ledger_ai_parse",
		Description: "Parse a natural-language expense/income/transfer note into a structured transaction draft.",
	}, func(ctx context.Context, _ *mcp.CallToolRequest, a aiParseArgs) (*mcp.CallToolResult, any, error) {
		raw, err := client.AIParse(ctx, a.Text)
		return jsonTextResult(raw, err)
	})

	mcp.AddTool(s, &mcp.Tool{
		Name:        "ledger_add_transaction",
		Description: "Preview or create a transaction. Defaults to dry-run (confirm=false); set confirm=true to write with an Idempotency-Key.",
	}, func(ctx context.Context, _ *mcp.CallToolRequest, a addTxArgs) (*mcp.CallToolResult, any, error) {
		raw, err := client.AddTransaction(ctx, TxAddInput{
			Type:        a.Type,
			AmountCents: a.AmountCents,
			AccountID:   a.AccountID,
			ToAccountID: a.ToAccountID,
			CategoryID:  a.CategoryID,
			OccurredOn:  a.Date,
			Remark:      a.Note,
			Tags:        a.Tags,
		}, a.Confirm)
		return jsonTextResult(raw, err)
	})

	return s
}

func serveMCP(ctx context.Context, client *Client, r io.Reader, w io.Writer) error {
	return newMCPServer(client).Run(ctx, &mcp.IOTransport{
		Reader: io.NopCloser(r),
		Writer: nopWriteCloser{w},
	})
}
