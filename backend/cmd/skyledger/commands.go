package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"net/http"
	"strings"

	"sky-ledger/internal/platform/buildinfo"
)

// App wires I/O, environment, config path, and HTTP client for CLI and MCP commands.
type App struct {
	Stdin      io.Reader
	Stdout     io.Writer
	Stderr     io.Writer
	ConfigPath string
	Getenv     func(string) string
	HTTPClient *http.Client
}

func (a *App) configPath() (string, error) {
	if strings.TrimSpace(a.ConfigPath) != "" {
		return a.ConfigPath, nil
	}
	return defaultConfigPath(a.Getenv)
}

func (a *App) loadClient(urlOverride, tokenOverride, bookOverride string) (*Client, string, error) {
	path, err := a.configPath()
	if err != nil {
		return nil, "", err
	}
	cfg, err := loadConfig(path, a.Getenv)
	if err != nil {
		return nil, "", err
	}
	if v := normalizeURL(urlOverride); v != "" {
		cfg.URL = v
	}
	if v := strings.TrimSpace(tokenOverride); v != "" {
		cfg.Token = v
	}
	if v := strings.TrimSpace(bookOverride); v != "" {
		cfg.Book = v
	}
	return newClient(cfg, a.HTTPClient), path, nil
}

func (a *App) writeJSON(v any) error {
	var raw []byte
	switch val := v.(type) {
	case json.RawMessage:
		var buf bytes.Buffer
		if err := json.Indent(&buf, val, "", "  "); err != nil {
			raw = val
		} else {
			raw = buf.Bytes()
		}
	default:
		var err error
		raw, err = json.MarshalIndent(v, "", "  ")
		if err != nil {
			return err
		}
	}
	_, err := fmt.Fprintf(a.Stdout, "%s\n", raw)
	return err
}

func newFlagSet(name string) *flag.FlagSet {
	fs := flag.NewFlagSet(name, flag.ContinueOnError)
	fs.SetOutput(io.Discard)
	return fs
}

// Run executes the CLI command specified by args.
func (a *App) Run(ctx context.Context, args []string) error {
	if len(args) == 0 {
		a.printUsage()
		return nil
	}

	switch args[0] {
	case "-h", "--help", "help":
		a.printUsage()
		return nil
	case "version", "--version":
		return a.writeJSON(map[string]string{"name": "skyledger", "version": buildinfo.Current().Version})
	case "auth":
		return a.runAuth(ctx, args[1:])
	case "summary":
		return a.runSummary(ctx, args[1:])
	case "accounts":
		return a.runAccounts(ctx, args[1:])
	case "categories":
		return a.runCategories(ctx, args[1:])
	case "budgets":
		return a.runBudgets(ctx, args[1:])
	case "books":
		return a.runBooks(ctx, args[1:])
	case "tx":
		return a.runTx(ctx, args[1:])
	case "analytics":
		return a.runAnalytics(ctx, args[1:])
	case "ai":
		return a.runAI(ctx, args[1:])
	case "mcp":
		client, _, err := a.loadClient("", "", "")
		if err != nil {
			return err
		}
		return serveMCP(ctx, client, a.Stdin, a.Stdout)
	default:
		return fmt.Errorf("unknown command %q (run `skyledger help`)", args[0])
	}
}

func (a *App) runAuth(ctx context.Context, args []string) error {
	if len(args) == 0 {
		return errors.New("usage: skyledger auth <login|status>")
	}
	switch args[0] {
	case "login":
		fs := newFlagSet("auth login")
		urlFlag := fs.String("url", "", "server base URL")
		bookFlag := fs.String("book", "", "default book ID")
		username := fs.String("username", "", "account username")
		password := fs.String("password", "", "account password")
		if err := fs.Parse(args[1:]); err != nil {
			return err
		}
		if *password == "" && a.Getenv != nil {
			*password = a.Getenv("SKYLEDGER_PASSWORD")
		}
		client, path, err := a.loadClient(*urlFlag, "", *bookFlag)
		if err != nil {
			return err
		}
		res, err := client.Login(ctx, *username, *password)
		if err != nil {
			return err
		}
		existing, _ := readConfigFile(path)
		updated := Config{
			URL:   client.BaseURL,
			Token: res.Token,
			Book:  existing.Book,
		}
		if strings.TrimSpace(*bookFlag) != "" {
			updated.Book = strings.TrimSpace(*bookFlag)
		}
		if err := saveConfig(path, updated); err != nil {
			return err
		}
		return a.writeJSON(map[string]any{
			"ok":          true,
			"url":         updated.URL,
			"book":        updated.Book,
			"config_path": path,
			"user":        res.User,
		})
	case "status":
		client, _, err := a.loadClient("", "", "")
		if err != nil {
			return err
		}
		raw, err := client.AuthStatus(ctx)
		if err != nil {
			return err
		}
		return a.writeJSON(raw)
	default:
		return fmt.Errorf("unknown auth subcommand %q (expected login or status)", args[0])
	}
}

func (a *App) runSummary(ctx context.Context, args []string) error {
	fs := newFlagSet("summary")
	month := fs.String("month", "", "month in YYYY-MM")
	if err := fs.Parse(args); err != nil {
		return err
	}
	client, _, err := a.loadClient("", "", "")
	if err != nil {
		return err
	}
	raw, err := client.Summary(ctx, *month)
	if err != nil {
		return err
	}
	return a.writeJSON(raw)
}

func (a *App) runAccounts(ctx context.Context, args []string) error {
	fs := newFlagSet("accounts")
	includeArchived := fs.Bool("include-archived", false, "include archived accounts")
	if err := fs.Parse(args); err != nil {
		return err
	}
	client, _, err := a.loadClient("", "", "")
	if err != nil {
		return err
	}
	raw, err := client.Accounts(ctx, *includeArchived)
	if err != nil {
		return err
	}
	return a.writeJSON(raw)
}

func (a *App) runCategories(ctx context.Context, args []string) error {
	fs := newFlagSet("categories")
	typ := fs.String("type", "", "expense or income")
	if err := fs.Parse(args); err != nil {
		return err
	}
	client, _, err := a.loadClient("", "", "")
	if err != nil {
		return err
	}
	raw, err := client.Categories(ctx, *typ)
	if err != nil {
		return err
	}
	return a.writeJSON(raw)
}

func (a *App) runBudgets(ctx context.Context, args []string) error {
	fs := newFlagSet("budgets")
	month := fs.String("month", "", "month in YYYY-MM")
	if err := fs.Parse(args); err != nil {
		return err
	}
	client, _, err := a.loadClient("", "", "")
	if err != nil {
		return err
	}
	raw, err := client.Budgets(ctx, *month)
	if err != nil {
		return err
	}
	return a.writeJSON(raw)
}

func (a *App) runBooks(ctx context.Context, args []string) error {
	if err := newFlagSet("books").Parse(args); err != nil {
		return err
	}
	client, _, err := a.loadClient("", "", "")
	if err != nil {
		return err
	}
	raw, err := client.Books(ctx)
	if err != nil {
		return err
	}
	return a.writeJSON(raw)
}

func (a *App) runTx(ctx context.Context, args []string) error {
	if len(args) == 0 {
		return errors.New("usage: skyledger tx <list|add>")
	}
	switch args[0] {
	case "list":
		return a.runTxList(ctx, args[1:])
	case "add":
		return a.runTxAdd(ctx, args[1:])
	default:
		return fmt.Errorf("unknown tx subcommand %q (expected list or add)", args[0])
	}
}

func (a *App) runTxList(ctx context.Context, args []string) error {
	fs := newFlagSet("tx list")
	from := fs.String("from", "", "start date YYYY-MM-DD")
	to := fs.String("to", "", "end date YYYY-MM-DD")
	month := fs.String("month", "", "month YYYY-MM")
	q := fs.String("q", "", "search query")
	tag := fs.String("tag", "", "tag filter")
	typ := fs.String("type", "", "expense|income|transfer")
	accountID := fs.Int64("account-id", 0, "account ID")
	categoryID := fs.Int64("category-id", -1, "category ID (0 for uncategorized)")
	limit := fs.Int("limit", 0, "page size")
	page := fs.Int("page", 0, "page number")
	if err := fs.Parse(args); err != nil {
		return err
	}
	client, _, err := a.loadClient("", "", "")
	if err != nil {
		return err
	}
	params := TxListParams{
		From:      *from,
		To:        *to,
		Month:     *month,
		Q:         *q,
		Tag:       *tag,
		Type:      *typ,
		AccountID: *accountID,
		Limit:     *limit,
		Page:      *page,
	}
	if *categoryID >= 0 {
		cid := *categoryID
		params.CategoryID = &cid
	}
	raw, err := client.ListTransactions(ctx, params)
	if err != nil {
		return err
	}
	return a.writeJSON(raw)
}

func (a *App) runTxAdd(ctx context.Context, args []string) error {
	fs := newFlagSet("tx add")
	typ := fs.String("type", "", "expense|income|transfer")
	amountCents := fs.Int64("amount-cents", 0, "amount in integer cents")
	accountID := fs.Int64("account-id", 0, "source account ID")
	toAccountID := fs.Int64("to-account-id", 0, "target account ID (transfer)")
	categoryID := fs.Int64("category-id", 0, "category ID")
	note := fs.String("note", "", "transaction note/remark")
	date := fs.String("date", "", "occurred date YYYY-MM-DD")
	tagsRaw := fs.String("tags", "", "comma-separated tags")
	confirm := fs.Bool("confirm", false, "actually write to ledger (default dry-run)")
	if err := fs.Parse(args); err != nil {
		return err
	}
	client, _, err := a.loadClient("", "", "")
	if err != nil {
		return err
	}
	in := TxAddInput{
		Type:        *typ,
		AmountCents: *amountCents,
		AccountID:   *accountID,
		OccurredOn:  *date,
		Remark:      *note,
	}
	if *toAccountID > 0 {
		v := *toAccountID
		in.ToAccountID = &v
	}
	if *categoryID > 0 {
		v := *categoryID
		in.CategoryID = &v
	}
	if strings.TrimSpace(*tagsRaw) != "" {
		for _, part := range strings.Split(*tagsRaw, ",") {
			if t := strings.TrimSpace(part); t != "" {
				in.Tags = append(in.Tags, t)
			}
		}
	}
	raw, err := client.AddTransaction(ctx, in, *confirm)
	if err != nil {
		return err
	}
	return a.writeJSON(raw)
}

func (a *App) runAnalytics(ctx context.Context, args []string) error {
	if len(args) == 0 {
		return errors.New("usage: skyledger analytics <overview|trend|yearly> [--month YYYY-MM | --year YYYY]")
	}
	kind := args[0]
	fs := newFlagSet("analytics " + kind)
	month := fs.String("month", "", "month in YYYY-MM")
	year := fs.String("year", "", "year in YYYY")
	if err := fs.Parse(args[1:]); err != nil {
		return err
	}
	client, _, err := a.loadClient("", "", "")
	if err != nil {
		return err
	}
	raw, err := client.Analytics(ctx, kind, *month, *year)
	if err != nil {
		return err
	}
	return a.writeJSON(raw)
}

func (a *App) runAI(ctx context.Context, args []string) error {
	if len(args) == 0 || args[0] != "parse" {
		return errors.New(`usage: skyledger ai parse "<text>"`)
	}
	fs := newFlagSet("ai parse")
	textFlag := fs.String("text", "", "natural language text")
	if err := fs.Parse(args[1:]); err != nil {
		return err
	}
	text := strings.TrimSpace(*textFlag)
	if text == "" {
		text = strings.TrimSpace(strings.Join(fs.Args(), " "))
	}
	client, _, err := a.loadClient("", "", "")
	if err != nil {
		return err
	}
	raw, err := client.AIParse(ctx, text)
	if err != nil {
		return err
	}
	return a.writeJSON(raw)
}

func (a *App) printUsage() {
	fmt.Fprint(a.Stdout, `skyledger - official CLI & stdio MCP server for sky-PersonalLedger

Usage:
  skyledger auth login [--url URL] --username USER --password PASS [--book ID]
  skyledger auth status
  skyledger summary [--month YYYY-MM]
  skyledger accounts [--include-archived]
  skyledger categories [--type expense|income]
  skyledger budgets [--month YYYY-MM]
  skyledger books
  skyledger tx list [--from YYYY-MM-DD] [--to YYYY-MM-DD] [--q TEXT] [--tag TAG] [--limit N]
  skyledger tx add --type expense|income|transfer --amount-cents N --account-id ID [--to-account-id ID] [--category-id ID] [--note TEXT] [--date YYYY-MM-DD] [--confirm]
  skyledger analytics <overview|trend|yearly> [--month YYYY-MM | --year YYYY]
  skyledger ai parse "<text>"
  skyledger mcp

Environment:
  SKYLEDGER_URL    Base server URL (e.g. http://127.0.0.1:8080)
  SKYLEDGER_TOKEN  Bearer token
  SKYLEDGER_BOOK   Book ID sent via X-Book-ID (default: main)
`)
}
