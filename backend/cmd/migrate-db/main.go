package main

import (
	"context"
	"flag"
	"fmt"
	"log"
	"strings"

	"sky-ledger/internal/platform/db"
)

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
	counts := make(map[string]int, len(db.AllTables))
	if err = dst.WithTx(context.Background(), func(tx *db.Tx) error {
		for _, table := range db.AllTables {
			n, e := copyTable(tx, src, table)
			if e != nil {
				return fmt.Errorf("copy %s: %w", table, e)
			}
			counts[table] = n
		}
		return db.ResetPostgresSequences(tx)
	}); err != nil {
		log.Fatal(err)
	}
	for _, table := range db.AllTables {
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
	stmt := fmt.Sprintf("insert into %s(%s) values(%s) on conflict do nothing", table, strings.Join(cols, ","), strings.Join(placeholders, ","))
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
