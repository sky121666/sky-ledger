package main

import (
	"context"
	"flag"
	"fmt"
	"log"
	"os"
	"strings"

	"sky-ledger/internal/platform/config"
	"sky-ledger/internal/platform/db"
)

type migrationReport struct {
	Counts          map[string]int64
	SourceBalances  int64
	SourceTxTotal   int64
	SourceLogDeltas int64
	DryRun          bool
}

func main() {
	source := flag.String("source", "ledger.db", "SQLite database path")
	dsn := flag.String("dsn", "", "PostgreSQL DSN (defaults to LEDGER_DB_DSN or LEDGER_POSTGRES_* env vars)")
	dryRun := flag.Bool("dry-run", false, "Validate source SQLite and target PostgreSQL without writing any rows")
	flag.Parse()

	targetDSN := strings.TrimSpace(*dsn)
	if targetDSN == "" {
		cfg := config.Load()
		if cfg.DBDSN != "" {
			targetDSN = cfg.DBDSN
		} else if cfg.PGHost != "" {
			targetDSN = config.BuildPostgresDSN(cfg.PGHost, cfg.PGPort, cfg.PGUser, cfg.PGPassword, cfg.PGDatabase, cfg.PGSSLMode)
		}
	}
	if !*dryRun && targetDSN == "" {
		log.Fatal("-dsn or LEDGER_DB_DSN / LEDGER_POSTGRES_* is required")
	}

	src, err := db.OpenSQLiteReadOnly(*source)
	if err != nil {
		log.Fatal("open source SQLite read-only: ", err)
	}
	defer src.Close()

	var dst *db.DB
	if targetDSN != "" {
		if *dryRun {
			dst, err = db.OpenPostgresReadOnly(targetDSN)
		} else {
			dst, err = db.OpenWithOptions(db.Options{Driver: db.DriverPostgres, DSN: targetDSN})
		}
		if err != nil {
			log.Fatal("open target PostgreSQL: ", err)
		}
		defer dst.Close()
	}

	report, err := runMigration(context.Background(), src, dst, *dryRun)
	if err != nil {
		log.Fatal(err)
	}
	for _, table := range db.AllTables {
		fmt.Printf("%-24s %d rows\n", table, report.Counts[table])
	}
	fmt.Printf("totals: account_balance=%d tx_amount=%d log_delta=%d\n", report.SourceBalances, report.SourceTxTotal, report.SourceLogDeltas)
	if report.DryRun {
		fmt.Println("dry-run completed (no rows written to PostgreSQL)")
		return
	}
	fmt.Println("SQLite to PostgreSQL migration completed and verified")
}

func runMigration(ctx context.Context, src, dst *db.DB, dryRun bool) (migrationReport, error) {
	report := migrationReport{Counts: make(map[string]int64, len(db.AllTables)), DryRun: dryRun}
	srcTables, err := existingSQLiteTables(src.RO)
	if err != nil {
		return report, err
	}
	for _, table := range db.AllTables {
		if !srcTables[table] {
			report.Counts[table] = 0
			continue
		}
		n, err := tableCount(src.RO, table)
		if err != nil {
			return report, fmt.Errorf("count source %s: %w", table, err)
		}
		report.Counts[table] = n
	}
	if err = checkBalances(src.RO); err != nil {
		return report, fmt.Errorf("source integrity check failed: %w", err)
	}
	if report.SourceBalances, report.SourceTxTotal, report.SourceLogDeltas, err = sumTotals(src.RO); err != nil {
		return report, err
	}
	if dst != nil {
		if err = ensureTargetEmpty(dst.RO); err != nil {
			return report, err
		}
	}
	if dryRun {
		return report, nil
	}
	if dst == nil {
		return report, fmt.Errorf("target PostgreSQL database is required")
	}

	err = dst.WithTx(ctx, func(tx *db.Tx) error {
		for _, table := range db.AllTables {
			if !srcTables[table] || report.Counts[table] == 0 {
				continue
			}
			copied, err := copyTable(tx, src, table)
			if err != nil {
				return fmt.Errorf("copy %s: %w", table, err)
			}
			if copied != report.Counts[table] {
				return fmt.Errorf("copy count mismatch for %s: copied=%d source=%d", table, copied, report.Counts[table])
			}
		}
		if err := db.ResetPostgresSequences(tx); err != nil {
			return err
		}
		for _, table := range db.AllTables {
			dstCount, err := tableCount(tx, table)
			if err != nil {
				return fmt.Errorf("verify count %s: %w", table, err)
			}
			if dstCount != report.Counts[table] {
				return fmt.Errorf("post-copy count mismatch for %s: dst=%d src=%d", table, dstCount, report.Counts[table])
			}
		}
		if err := checkBalances(tx); err != nil {
			return fmt.Errorf("target integrity check failed: %w", err)
		}
		dstBal, dstTx, dstLog, err := sumTotals(tx)
		if err != nil {
			return err
		}
		if dstBal != report.SourceBalances || dstTx != report.SourceTxTotal || dstLog != report.SourceLogDeltas {
			return fmt.Errorf("post-copy totals mismatch: dst=(%d,%d,%d) src=(%d,%d,%d)",
				dstBal, dstTx, dstLog, report.SourceBalances, report.SourceTxTotal, report.SourceLogDeltas)
		}
		return verifySequences(tx)
	})
	return report, err
}

func existingSQLiteTables(q db.Query) (map[string]bool, error) {
	rows, err := q.Query("select name from sqlite_master where type='table'")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]bool{}
	for rows.Next() {
		var name string
		if err = rows.Scan(&name); err != nil {
			return nil, err
		}
		out[name] = true
	}
	return out, rows.Err()
}

func ensureTargetEmpty(q db.Query) error {
	for _, table := range db.AllTables {
		var exists bool
		if err := q.QueryRow("select to_regclass(?) is not null", table).Scan(&exists); err != nil {
			return fmt.Errorf("inspect target %s: %w", table, err)
		}
		if !exists {
			continue
		}
		n, err := tableCount(q, table)
		if err != nil {
			return fmt.Errorf("inspect target %s: %w", table, err)
		}
		if n > 0 {
			return fmt.Errorf("target PostgreSQL table %q is not empty (%d rows); refusing to overwrite", table, n)
		}
	}
	return nil
}

func tableCount(q db.Query, table string) (int64, error) {
	var n int64
	err := q.QueryRow("select count(*) from " + table).Scan(&n)
	return n, err
}

func sumTotals(q db.Query) (balances, txAmount, logDelta int64, err error) {
	if err = q.QueryRow("select coalesce(sum(balance_cents),0) from accounts").Scan(&balances); err != nil {
		return 0, 0, 0, err
	}
	if err = q.QueryRow("select coalesce(sum(amount_cents),0) from transactions").Scan(&txAmount); err != nil {
		return 0, 0, 0, err
	}
	if err = q.QueryRow("select coalesce(sum(delta_cents),0) from account_logs").Scan(&logDelta); err != nil {
		return 0, 0, 0, err
	}
	return balances, txAmount, logDelta, nil
}

func checkBalances(q db.Query) error {
	var bad bool
	err := q.QueryRow(`select exists(select 1 from accounts a where (type in ('credit','loan') and balance_cents<0) or balance_cents!=initial_balance_cents+coalesce((select sum(delta_cents) from account_logs where account_id=a.id),0))
 or exists(select 1 from transactions t join categories k on k.id=t.category_id where t.type<>k.type)`).Scan(&bad)
	if err != nil {
		return err
	}
	if bad {
		return fmt.Errorf("account balance or transaction category mismatch detected")
	}
	return nil
}

func verifySequences(tx *db.Tx) error {
	for _, table := range db.SerialTables {
		var maxID, lastVal int64
		if err := tx.QueryRow("select coalesce(max(id),0) from " + table).Scan(&maxID); err != nil {
			return err
		}
		if maxID == 0 {
			continue
		}
		if err := tx.QueryRow(fmt.Sprintf("select last_value from %s_id_seq", table)).Scan(&lastVal); err != nil {
			return fmt.Errorf("verify sequence %s: %w", table, err)
		}
		if lastVal < maxID {
			return fmt.Errorf("sequence %s_id_seq last_value=%d < max(id)=%d", table, lastVal, maxID)
		}
	}
	return nil
}

func copyTable(tx *db.Tx, src *db.DB, table string) (int64, error) {
	rows, err := src.RO.Query("select * from " + table)
	if err != nil {
		return 0, err
	}
	defer rows.Close()
	cols, err := rows.Columns()
	if err != nil {
		return 0, err
	}
	placeholders := make([]string, len(cols))
	for i := range placeholders {
		placeholders[i] = "?"
	}
	stmt := fmt.Sprintf("insert into %s(%s) values(%s)", table, strings.Join(cols, ","), strings.Join(placeholders, ","))
	var count int64
	for rows.Next() {
		values := make([]any, len(cols))
		dest := make([]any, len(cols))
		for i := range values {
			dest[i] = &values[i]
		}
		if err := rows.Scan(dest...); err != nil {
			return 0, err
		}
		if _, err := tx.Exec(stmt, values...); err != nil {
			return 0, err
		}
		count++
	}
	return count, rows.Err()
}

func init() {
	log.SetOutput(os.Stderr)
}
