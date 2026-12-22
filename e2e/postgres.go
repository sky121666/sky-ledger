// Test-only supervisor. Built from backend/ so it shares the server's pgx.
// Each run owns a whole database, including every child ledger schema.
package main

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"io"
	"net/url"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5"
)

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	// A killed Playwright worker also closes our stdin.
	go func() {
		_, _ = io.Copy(io.Discard, os.Stdin)
		stop()
	}()
	if err := run(ctx); err != nil {
		// Never print pgx, URL or server errors that may contain credentials.
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func databaseURL(dsn, name string) (string, error) {
	u, err := url.Parse(dsn)
	if err != nil || (u.Scheme != "postgres" && u.Scheme != "postgresql") || u.Host == "" {
		return "", errors.New("LEDGER_E2E_POSTGRES_DSN must be a PostgreSQL URL")
	}
	// pgx lets these query parameters override the database in the URL path.
	params := u.Query()
	params.Del("database")
	params.Del("dbname")
	u.Path, u.RawPath, u.RawQuery = "/"+name, "", params.Encode()
	isolated := u.String()
	cfg, err := pgx.ParseConfig(isolated)
	if err != nil || cfg.Database != name {
		return "", errors.New("cannot isolate PostgreSQL test database")
	}
	return isolated, nil
}

func run(ctx context.Context) (result error) {
	dsn := strings.TrimSpace(os.Getenv("LEDGER_E2E_POSTGRES_DSN"))
	name := "ledger_e2e_" + strings.ToLower(rand.Text())
	isolated, err := databaseURL(dsn, name)
	if err != nil {
		return err
	}
	setup, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	admin, err := pgx.Connect(setup, dsn)
	if err != nil {
		return errors.New("cannot connect to the E2E PostgreSQL server")
	}
	defer admin.Close(context.Background())
	id := pgx.Identifier{name}.Sanitize()
	if _, err := admin.Exec(setup, "CREATE DATABASE "+id+" TEMPLATE template0"); err != nil {
		return errors.New("cannot create E2E database (requires CREATEDB)")
	}
	defer func() {
		cleanup, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if _, err := admin.Exec(cleanup, "DROP DATABASE "+id+" WITH (FORCE)"); err != nil {
			result = errors.Join(result, errors.New("failed to remove E2E database "+name))
		}
	}()

	bin, err := os.Executable()
	if err != nil {
		return errors.New("cannot locate E2E executable")
	}
	cmd := exec.CommandContext(ctx, filepath.Join(filepath.Dir(bin), "sky-ledger-server"))
	cmd.Env = append(os.Environ(), "LEDGER_E2E_POSTGRES_DSN=", "LEDGER_DB_DSN="+isolated)
	cmd.Cancel = func() error { return cmd.Process.Signal(syscall.SIGTERM) }
	cmd.WaitDelay = 3 * time.Second
	if err := cmd.Run(); err != nil && ctx.Err() == nil {
		return errors.New("E2E server failed to start or exited unexpectedly")
	}
	return nil
}
