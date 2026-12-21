package main

import (
	"context"
	"flag"
	"fmt"
	"log"

	"sky-ledger/internal/platform/db"
)

var tables = []string{
	"users", "preferences", "accounts", "categories", "tags", "transactions", "requests", "account_logs",
	"templates", "recurring", "budgets", "plans", "lendings", "records", "inventory_items", "inventory_images",
	"batches", "providers", "notification_channels", "notification_logs", "notification_jobs", "webhook_tokens",
}

var serialTables = []string{
	"accounts", "categories", "tags", "transactions", "account_logs", "templates", "recurring", "budgets",
	"plans", "lendings", "records", "inventory_items", "batches", "providers", "notification_channels",
	"notification_logs", "notification_jobs", "webhook_tokens",
}

func main() {
	source := flag.String("source", "ledger.db", "SQLite database path")
	dsn := flag.String("dsn", "", "PostgreSQL DSN")
	flag.Parse()
	if *dsn == "" {
		log.Fatal("-dsn is required")
	}
	src, err := db.OpenWithOptions(db.Options{Driver: db.DriverSQLite, Path: *source})
	if err != nil {
		log.Fatal(err)
	}
	defer src.Close()
	dst, err := db.OpenWithOptions(db.Options{Driver: db.DriverPostgres, DSN: *dsn})
	if err != nil {
		log.Fatal(err)
	}
	defer dst.Close()
	var count int
	if err = dst.RO.QueryRow("select count(*) from users").Scan(&count); err != nil {
		log.Fatal(err)
	}
	if count > 0 {
		log.Fatal("target PostgreSQL already contains users, refusing to merge")
	}
	counts := make(map[string]int, len(tables))
	if err = dst.WithTx(context.Background(), func(tx *db.Tx) error {
		for _, table := range tables {
			n, e := copyTable(tx, src, table)
			if e != nil {
				return fmt.Errorf("copy %s: %w", table, e)
			}
			counts[table] = n
		}
		for _, table := range serialTables {
			stmt := fmt.Sprintf("select setval(pg_get_serial_sequence('%s','id'), coalesce(max(id),1), max(id) is not null) from %s", table, table)
			if _, e := tx.Exec(stmt); e != nil {
				return fmt.Errorf("reset sequence %s: %w", table, e)
			}
		}
		return nil
	}); err != nil {
		log.Fatal(err)
	}
	for _, table := range tables {
		fmt.Printf("%-24s %d rows\n", table, counts[table])
	}
	fmt.Println("SQLite to PostgreSQL migration completed")
}

func copyTable(tx *db.Tx, src *db.DB, table string) (int, error) {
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
	stmt := fmt.Sprintf("insert into %s(%s) values(%s) on conflict do nothing", table, join(cols), join(placeholders))
	count := 0
	for rows.Next() {
		values := make([]any, len(cols))
		dest := make([]any, len(cols))
		for i := range values {
			dest[i] = &values[i]
		}
		if err := rows.Scan(dest...); err != nil {
			return 0, err
		}
		result, err := tx.Exec(stmt, values...)
		if err != nil {
			return 0, err
		}
		affected, err := result.RowsAffected()
		if err != nil {
			return 0, err
		}
		count += int(affected)
	}
	return count, rows.Err()
}

func join(values []string) string {
	result := ""
	for i, value := range values {
		if i > 0 {
			result += ","
		}
		result += value
	}
	return result
}
