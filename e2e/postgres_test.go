package main

import (
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"
)

func TestIsolatedDatabaseURL(t *testing.T) {
	const name = "ledger_e2e_owned"
	for _, dsn := range []string{
		"postgres://runner:p%40ss@localhost:5433/original?sslmode=disable",
		"postgresql://runner:p%40ss@localhost:5433/orig%2Fname?sslmode=disable&dbname=old&database=other",
	} {
		isolated, err := databaseURL(dsn, name)
		if err != nil {
			t.Fatal(err)
		}
		cfg, err := pgx.ParseConfig(isolated)
		if err != nil || cfg.Database != name || cfg.User != "runner" || cfg.Password != "p@ss" ||
			cfg.Host != "localhost" || cfg.Port != 5433 || cfg.TLSConfig != nil {
			t.Fatal("expected only the database name to change")
		}
	}
}

func TestInvalidDatabaseURLRedactsCredentials(t *testing.T) {
	for _, dsn := range []string{
		"postgres://runner:secret@localhost/%zz",
		"https://runner:secret@localhost",
		"postgres://runner:secret@localhost/base?sslmode=invalid",
	} {
		if _, err := databaseURL(dsn, "ledger_e2e_owned"); err == nil || strings.Contains(err.Error(), "secret") {
			t.Fatal("expected sanitized DSN failure")
		}
	}
}
