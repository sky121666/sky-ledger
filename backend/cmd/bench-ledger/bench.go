package main

import (
	"context"
	"fmt"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/jackc/pgx/v5"
)

type endpointCase struct {
	name string
	path string
}

type latencySummary struct {
	name   string
	count  int
	errors int
	p50    time.Duration
	p95    time.Duration
	p99    time.Duration
	max    time.Duration
}

func runBench(ctx context.Context, cfg config, client *apiClient) error {
	conn, err := pgx.Connect(ctx, cfg.pgDSN)
	if err != nil {
		return fmt.Errorf("connect postgres: %w", err)
	}
	defer conn.Close(ctx)

	cases := []endpointCase{
		{"widgets/bundle (2026-12)", "/api/v1/widgets/bundle?month=2026-12"},
		{"transactions list (all, p1)", "/api/v1/transactions?page=1&page_size=30"},
		{"transactions filter (month+expense)", "/api/v1/transactions?month=2026-12&type=expense&page=1&page_size=30"},
		{"transactions search (q=咖啡)", "/api/v1/transactions?q=" + url.QueryEscape("咖啡") + "&page=1&page_size=30"},
		{"transactions tag (tag=餐饮)", "/api/v1/transactions?tag=" + url.QueryEscape("餐饮") + "&page=1&page_size=30"},
		{"analytics/overview (month)", "/api/v1/analytics/overview?period=month&value=2026-12"},
		{"analytics/overview (year)", "/api/v1/analytics/overview?period=year&value=2026"},
		{"analytics/trend (month/calendar)", "/api/v1/analytics/trend?period=month&value=2026-12"},
		{"analytics/trend (year)", "/api/v1/analytics/trend?period=year&value=2026"},
		{"analytics/categories (year)", "/api/v1/analytics/categories?period=year&value=2026&type=expense"},
		{"analytics/yearly (2026)", "/api/v1/analytics/yearly?year=2026"},
		{"analytics/net-worth-history (year)", "/api/v1/analytics/net-worth-history?period=year&value=2026"},
		{"accounts list", "/api/v1/accounts"},
		{"budgets summary (2026-12)", "/api/v1/budgets?month=2026-12"},
	}

	fmt.Printf("\n=== 1. Core API Benchmark (concurrency=%d, iters=%d) ===\n", cfg.concurrency, cfg.iters)
	fmt.Println("| Endpoint | Requests | Errors | P50 | P95 | P99 | Max |")
	fmt.Println("| --- | ---: | ---: | ---: | ---: | ---: | ---: |")
	for _, tc := range cases {
		// Warmup
		_, _, _ = client.do(ctx, http.MethodGet, tc.path, "", nil, nil)
		s := benchEndpoint(ctx, client, tc, cfg.concurrency, cfg.iters)
		fmt.Printf("| %s | %d | %d | %s | %s | %s | %s |\n",
			s.name, s.count, s.errors, fmtDur(s.p50), fmtDur(s.p95), fmtDur(s.p99), fmtDur(s.max))
	}

	// 2. CSV 2,000 rows import benchmark
	fmt.Printf("\n=== 2. CSV Batch Import Benchmark (%d rows) ===\n", cfg.csvRows)
	if err := benchCSVImport(ctx, client, cfg.csvRows); err != nil {
		fmt.Printf("CSV import benchmark error: %v\n", err)
	}

	// 3. 40 Secondary Books concurrent switching benchmark
	fmt.Printf("\n=== 3. Multi-Book Concurrent Switching (%d books) ===\n", cfg.bookCount)
	if err := benchBookSwitching(ctx, conn, client, cfg.bookCount); err != nil {
		return err
	}
	return nil
}

func benchEndpoint(ctx context.Context, client *apiClient, tc endpointCase, concurrency, iters int) latencySummary {
	durs := make([]time.Duration, iters)
	var errCount atomic.Int64
	jobs := make(chan int, iters)
	for i := range iters {
		jobs <- i
	}
	close(jobs)

	var wg sync.WaitGroup
	for range concurrency {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for idx := range jobs {
				_, d, err := client.do(ctx, http.MethodGet, tc.path, "", nil, nil)
				durs[idx] = d
				if err != nil {
					errCount.Add(1)
				}
			}
		}()
	}
	wg.Wait()
	return summarize(tc.name, durs, int(errCount.Load()))
}

func summarize(name string, durs []time.Duration, errCount int) latencySummary {
	sorted := slices.Clone(durs)
	slices.Sort(sorted)
	pct := func(p float64) time.Duration {
		if len(sorted) == 0 {
			return 0
		}
		idx := int(float64(len(sorted)-1) * p)
		return sorted[idx]
	}
	return latencySummary{
		name:   name,
		count:  len(sorted),
		errors: errCount,
		p50:    pct(0.50),
		p95:    pct(0.95),
		p99:    pct(0.99),
		max:    pct(1.00),
	}
}

func fmtDur(d time.Duration) string {
	return fmt.Sprintf("%.1fms", float64(d.Microseconds())/1000.0)
}

func benchCSVImport(ctx context.Context, client *apiClient, rows int) error {
	accts, err := client.listAccounts(ctx, "")
	if err != nil || len(accts) == 0 {
		return fmt.Errorf("list accounts: %w", err)
	}
	cats, err := client.listCategories(ctx, "")
	if err != nil {
		return fmt.Errorf("list categories: %w", err)
	}
	var expCatID int64
	for _, c := range cats {
		if c.Type == "expense" {
			expCatID = c.ID
			break
		}
	}
	var sb strings.Builder
	sb.WriteString("occurred_on,type,amount_cents,account_id,category_id,remark,tags\n")
	for i := 1; i <= rows; i++ {
		day := (i % 25) + 1
		fmt.Fprintf(&sb, "2026-12-%02d,expense,%d,%d,%d,CSV批量测试流水#%d,\"[\"\"压测导入\"\"]\"\n",
			day, 1000+i, accts[0].ID, expCatID, i)
	}
	csvContent := sb.String()

	var preview struct {
		PreviewToken string `json:"preview_token"`
		ReadyCount   int    `json:"ready_count"`
		Skipped      int    `json:"skipped"`
	}
	_, dPreview, err := client.do(ctx, http.MethodPost, "/api/v1/transactions/import/csv", "", map[string]any{
		"csv_content":            csvContent,
		"default_account_id":     accts[0].ID,
		"auto_match_account":     false,
		"skip_manual_duplicates": false,
		"dry_run":                true,
	}, &preview)
	if err != nil {
		return fmt.Errorf("csv dry_run: %w", err)
	}
	fmt.Printf("- CSV dry_run (%d rows): %s (ready=%d, skipped=%d)\n", rows, fmtDur(dPreview), preview.ReadyCount, preview.Skipped)

	var commit struct {
		BatchID  int64 `json:"batch_id"`
		Imported int   `json:"imported"`
		Skipped  int   `json:"skipped"`
	}
	_, dCommit, err := client.do(ctx, http.MethodPost, "/api/v1/transactions/import/csv", "", map[string]any{
		"csv_content":            csvContent,
		"default_account_id":     accts[0].ID,
		"auto_match_account":     false,
		"skip_manual_duplicates": false,
		"dry_run":                false,
		"preview_token":          preview.PreviewToken,
	}, &commit)
	if err != nil {
		return fmt.Errorf("csv commit: %w", err)
	}
	fmt.Printf("- CSV commit (%d rows): %s (batch_id=%d, imported=%d, skipped=%d)\n", rows, fmtDur(dCommit), commit.BatchID, commit.Imported, commit.Skipped)

	// Undo batch so main book stays at exact 100,000 rows for apples-to-apples re-testing
	if commit.BatchID > 0 {
		var detail struct {
			UndoToken string `json:"undo_token"`
		}
		if _, _, err := client.do(ctx, http.MethodGet, fmt.Sprintf("/api/v1/transactions/import/batches/%d", commit.BatchID), "", nil, &detail); err == nil && detail.UndoToken != "" {
			_, dUndo, err := client.do(ctx, http.MethodPost, fmt.Sprintf("/api/v1/transactions/import/batches/%d/undo", commit.BatchID), "", map[string]any{
				"undo_token": detail.UndoToken,
			}, nil)
			if err != nil {
				fmt.Printf("- CSV undo warning: %v\n", err)
			} else {
				fmt.Printf("- CSV undo (cleanup): %s\n", fmtDur(dUndo))
			}
		}
	}
	return nil
}

func pgConnStats(ctx context.Context, conn *pgx.Conn) (total, active, idle int, err error) {
	err = conn.QueryRow(ctx, `
		SELECT count(*),
		       count(*) FILTER (WHERE state = 'active'),
		       count(*) FILTER (WHERE state = 'idle')
		FROM pg_stat_activity
		WHERE datname = current_database() AND pid <> pg_backend_pid()
	`).Scan(&total, &active, &idle)
	return
}

func benchBookSwitching(ctx context.Context, conn *pgx.Conn, client *apiClient, want int) error {
	books, err := client.listBooks(ctx)
	if err != nil {
		return err
	}
	var secIDs []string
	for _, b := range books {
		if b.ID != "main" {
			secIDs = append(secIDs, b.ID)
		}
	}
	if len(secIDs) == 0 {
		return fmt.Errorf("no secondary books found")
	}
	if len(secIDs) > want {
		secIDs = secIDs[:want]
	}

	bTot, bAct, bIdle, _ := pgConnStats(ctx, conn)
	fmt.Printf("- PG connections BEFORE switch: total=%d active=%d idle=%d\n", bTot, bAct, bIdle)

	const totalReqs = 320
	const workers = 16
	paths := []string{"/api/v1/widgets/bundle?month=2026-12", "/api/v1/accounts", "/api/v1/transactions?page=1&page_size=20"}
	durs := make([]time.Duration, totalReqs)
	var errCount atomic.Int64
	var peakConns atomic.Int64
	var firstErr sync.Once

	stopPoll := make(chan struct{})
	go func() {
		ticker := time.NewTicker(250 * time.Millisecond)
		defer ticker.Stop()
		for {
			select {
			case <-stopPoll:
				return
			case <-ticker.C:
				t, _, _, e := pgConnStats(ctx, conn)
				if e == nil {
					for {
						cur := peakConns.Load()
						if int64(t) <= cur || peakConns.CompareAndSwap(cur, int64(t)) {
							break
						}
					}
				}
			}
		}
	}()

	jobs := make(chan int, totalReqs)
	for i := range totalReqs {
		jobs <- i
	}
	close(jobs)

	var wg sync.WaitGroup
	for range workers {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for idx := range jobs {
				bookID := secIDs[idx%len(secIDs)]
				path := paths[idx%len(paths)]
				_, d, err := client.do(ctx, http.MethodGet, path, bookID, nil, nil)
				durs[idx] = d
				if err != nil {
					errCount.Add(1)
					firstErr.Do(func() {
						fmt.Printf("  [first switch error] book=%s path=%s err=%v\n", bookID, path, err)
					})
				}
			}
		}()
	}
	wg.Wait()
	close(stopPoll)

	aTot, aAct, aIdle, _ := pgConnStats(ctx, conn)
	s := summarize("40-book concurrent switch", durs, int(errCount.Load()))
	fmt.Printf("- 40-book switch (%d reqs, %d workers): errors=%d P50=%s P95=%s P99=%s Max=%s\n",
		s.count, workers, s.errors, fmtDur(s.p50), fmtDur(s.p95), fmtDur(s.p99), fmtDur(s.max))
	fmt.Printf("- PG connections PEAK during switch: %d\n", peakConns.Load())
	fmt.Printf("- PG connections AFTER switch: total=%d active=%d idle=%d\n", aTot, aAct, aIdle)
	return nil
}
