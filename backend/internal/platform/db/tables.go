package db

import (
	"fmt"
	"strings"
)

// AllTables lists every table in foreign-key-safe insertion order.
var AllTables = []string{
	"users", "preferences", "accounts", "categories", "tags", "transactions", "requests", "account_logs",
	"templates", "recurring", "budgets", "plans", "lendings", "records", "inventory_items", "inventory_images",
	"batches", "providers", "notification_channels", "notification_logs", "notification_jobs", "webhook_tokens", "duplicate_ignore_rules",
}

// SerialTables lists every table backed by a BIGSERIAL id sequence on PostgreSQL.
var SerialTables = []string{
	"accounts", "categories", "tags", "transactions", "requests", "account_logs", "templates", "recurring",
	"budgets", "plans", "lendings", "records", "inventory_items", "batches", "providers",
	"notification_channels", "notification_logs", "notification_jobs", "webhook_tokens", "duplicate_ignore_rules",
}

// ResetPostgresSequences syncs every BIGSERIAL sequence to max(id) after explicit-ID imports.
func ResetPostgresSequences(q Query) error {
	if !IsPostgres(q) {
		return nil
	}
	for _, table := range SerialTables {
		stmt := fmt.Sprintf(
			"select setval(pg_get_serial_sequence('%s','id'), coalesce(max(id),1), max(id) is not null) from %s",
			table, table,
		)
		if _, err := q.Exec(stmt); err != nil {
			return fmt.Errorf("reset sequence %s: %w", table, err)
		}
	}
	return nil
}

// TruncateAllPostgresSQL builds a deterministic truncate statement for isolated tests.
func TruncateAllPostgresSQL() string {
	return "TRUNCATE " + strings.Join(AllTables, ",") + " RESTART IDENTITY CASCADE"
}
