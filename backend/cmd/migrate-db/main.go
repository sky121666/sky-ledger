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
	for _, table := range tables {
		n, err := copyTable(src, dst, table)
		if err != nil {
			log.Fatalf("copy %s: %v", table, err)
		}
		fmt.Printf("%-24s %d rows\n", table, n)
	}
	for _, table := range serialTables {
		stmt := fmt.Sprintf("select setval(pg_get_serial_sequence('%s','id'), coalesce(max(id),1), max(id) is not null) from %s", table, table)
		if _, err = dst.RW.Exec(stmt); err != nil {
			log.Fatalf("reset sequence %s: %v", table, err)
		}
	}
	fmt.Println("SQLite to PostgreSQL migration completed")
}

func copyTable(src, dst *db.DB, table string) (int, error) {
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
	err = dst.WithTx(context.Background(), func(tx *db.Tx) error {
		for rows.Next() {
			values := make([]any, len(cols))
			dest := make([]any, len(cols))
			for i := range values {
				dest[i] = &values[i]
			}
			if err := rows.Scan(dest...); err != nil {
				return err
			}
			if _, err := tx.Exec(stmt, values...); err != nil {
				return err
			}
			count++
		}
		return rows.Err()
	})
	return count, err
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
