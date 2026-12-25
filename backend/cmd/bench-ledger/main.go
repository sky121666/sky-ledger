package main

import (
	"context"
	"flag"
	"fmt"
	"os"
	"time"
)

type config struct {
	mode        string
	baseURL     string
	pgDSN       string
	username    string
	password    string
	txCount     int
	bookCount   int
	concurrency int
	iters       int
	csvRows     int
	forceSeed   bool
}

func main() {
	var cfg config
	flag.StringVar(&cfg.mode, "mode", "all", "seed | bench | all")
	flag.StringVar(&cfg.baseURL, "base-url", "http://10.255.255.245:18088", "target server base URL")
	flag.StringVar(&cfg.pgDSN, "pg-dsn", "postgres://ledger_bench:bench_pg_password_2026@10.255.255.245:15432/ledger_bench?sslmode=disable", "PostgreSQL DSN")
	flag.StringVar(&cfg.username, "user", "benchadmin", "admin username")
	flag.StringVar(&cfg.password, "pass", "BenchPass2026!", "admin password")
	flag.IntVar(&cfg.txCount, "tx-count", 100000, "number of transactions to seed in main book")
	flag.IntVar(&cfg.bookCount, "books", 40, "number of secondary books to create and benchmark")
	flag.IntVar(&cfg.concurrency, "concurrency", 8, "concurrent workers for API benchmarks")
	flag.IntVar(&cfg.iters, "iters", 40, "requests per endpoint benchmark")
	flag.IntVar(&cfg.csvRows, "csv-rows", 2000, "rows for CSV batch import benchmark")
	flag.BoolVar(&cfg.forceSeed, "force-seed", false, "re-seed even if main book already has data")
	flag.Parse()

	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Minute)
	defer cancel()

	client := newAPIClient(cfg.baseURL)
	if err := client.ensureAuth(ctx, cfg.username, cfg.password); err != nil {
		fmt.Fprintf(os.Stderr, "auth failed: %v\n", err)
		os.Exit(1)
	}

	if cfg.mode == "seed" || cfg.mode == "all" {
		if err := runSeed(ctx, cfg, client); err != nil {
			fmt.Fprintf(os.Stderr, "seed failed: %v\n", err)
			os.Exit(1)
		}
	}
	if cfg.mode == "csv" {
		if err := benchCSVImport(ctx, client, cfg.csvRows); err != nil {
			fmt.Fprintf(os.Stderr, "csv bench failed: %v\n", err)
			os.Exit(1)
		}
		return
	}
	if cfg.mode == "bench" || cfg.mode == "all" {
		if err := runBench(ctx, cfg, client); err != nil {
			fmt.Fprintf(os.Stderr, "bench failed: %v\n", err)
			os.Exit(1)
		}
	}
}
