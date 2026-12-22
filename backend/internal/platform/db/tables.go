package db

import (
	"encoding/json"
	"fmt"
	"math"
	"slices"
	"strings"

	"sky-ledger/internal/platform/errs"
)

var tablesV7 = []string{
	"users", "preferences", "accounts", "categories", "tags", "transactions", "requests", "sync_operations", "account_logs",
	"templates", "recurring", "budgets", "plans", "lendings", "records", "inventory_items", "inventory_images",
	"batches", "providers", "notification_channels", "notification_logs", "notification_jobs", "webhook_tokens", "duplicate_ignore_rules", "import_batches",
}

var serialTablesV7 = []string{
	"accounts", "categories", "tags", "transactions", "requests", "account_logs", "templates", "recurring",
	"budgets", "plans", "lendings", "records", "inventory_items", "batches", "providers",
	"notification_channels", "notification_logs", "notification_jobs", "webhook_tokens", "duplicate_ignore_rules", "import_batches",
}

// AllTables lists every transferable table in foreign-key-safe insertion order.
// The migration journal and schema/import metadata stay local to each database.
var AllTables = tablesV7

// SerialTables lists every table backed by a BIGSERIAL id sequence on PostgreSQL.
var SerialTables = serialTablesV7

// ResetPostgresSequences syncs all sequences after full database imports.
func ResetPostgresSequences(q Query) error {
	return ResetImportedSequences(q, nil)
}

// ResetImportedSequences keeps the source SQLite high-water marks even when
// the corresponding rows have already been deleted before migration.
func ResetImportedSequences(q Query, floors map[string]int64) error {
	return resetSequences(q, AllTables, false, floors)
}

// ResetBusinessSequences only touches restored serial tables. Even if the caller
// supplies AllTables, identity, device, book and credential tables stay intact.
func ResetBusinessSequences(q Query, tables []string) error {
	return resetSequences(q, tables, true, nil)
}

func resetSequences(q Query, tables []string, businessOnly bool, floors map[string]int64) error {
	var history map[string]int64
	if slices.Contains(tables, "accounts") || slices.Contains(tables, "categories") {
		var err error
		if history, err = historyReferenceIDs(q); err != nil {
			return err
		}
	}
	for _, table := range SerialTables {
		if !slices.Contains(tables, table) {
			continue
		}
		if businessOnly && !slices.Contains(serialTablesV7, table) && !slices.Contains(extensionsV8.business, table) {
			continue
		}
		if err := resetSequence(q, table, max(floors[table], history[table])); err != nil {
			return fmt.Errorf("reset sequence %s: %w", table, err)
		}
	}
	return nil
}

// A replay must fail when an old reference no longer exists, even after a
// restore into a fresh database. Stream the snapshots once, retaining only IDs.
func historyReferenceIDs(q Query) (map[string]int64, error) {
	rows, err := q.Query("select before_json,after_json from transaction_history")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	ids := map[string]int64{}
	for rows.Next() {
		var before, after []byte
		if err := rows.Scan(&before, &after); err != nil {
			return nil, err
		}
		for _, raw := range [][]byte{before, after} {
			var snapshot struct {
				Account   *int64 `json:"account_id"`
				ToAccount *int64 `json:"to_account_id"`
				Category  *int64 `json:"category_id"`
			}
			if json.Unmarshal(raw, &snapshot) != nil {
				return nil, errs.Invalid()
			}
			for _, ref := range []struct {
				table string
				id    *int64
			}{{"accounts", snapshot.Account}, {"accounts", snapshot.ToAccount}, {"categories", snapshot.Category}} {
				if ref.id == nil {
					continue
				}
				if *ref.id <= 0 || *ref.id >= math.MaxInt64-1 {
					return nil, errs.Invalid()
				}
				ids[ref.table] = max(ids[ref.table], *ref.id)
			}
		}
	}
	return ids, rows.Err()
}

// Deleted rows can still be referenced by history and reconciliation snapshots.
// Reusing those IDs would attach history to an unrelated transaction or account.
func resetSequence(q Query, table string, floor int64) error {
	ids := "select max(id) as id from " + table
	switch table {
	case "transactions":
		ids += " union all select max(transaction_id) from account_logs" +
			" union all select max(transaction_id) from transaction_history" +
			" union all select max(transaction_id) from bank_links" +
			" union all select max(transaction_id) from shopping_receipts where transaction_id>0"
	case "accounts":
		ids += " union all select max(account_id) from bank_reports"
	case "categories":
		ids += " union all select max(scope) from budget_rollovers where scope>0"
	default:
		if !IsPostgres(q) && floor == 0 {
			// SQLite already advances AUTOINCREMENT for explicit IDs.
			return nil
		}
	}
	var highest int64
	if err := q.QueryRow("select coalesce(max(id),0) from (" + ids + ") as history").Scan(&highest); err != nil {
		return err
	}
	highest = max(highest, floor)
	if highest >= math.MaxInt64-1 {
		return errs.BadRequest("历史编号超出可用范围")
	}
	if !IsPostgres(q) {
		return reserveSQLiteIDs(q, table, highest)
	}
	// PostgreSQL returns a schema-qualified, quoted identifier. RESTART, unlike
	// setval, rolls back with a failed restore or multi-book migration.
	var sequence string
	if err := q.QueryRow("select pg_get_serial_sequence(?, 'id')", table).Scan(&sequence); err != nil {
		return err
	}
	if _, err := q.Exec(fmt.Sprintf("alter sequence %s restart with %d", sequence, highest+1)); err != nil {
		return err
	}
	var next int64
	var called bool
	if err := q.QueryRow("select last_value,is_called from "+sequence).Scan(&next, &called); err != nil {
		return err
	}
	if next != highest+1 || called {
		return fmt.Errorf("unexpected restart value %d (called=%t), want %d", next, called, highest+1)
	}
	return nil
}

// TruncateAllPostgresSQL builds a deterministic truncate statement for isolated tests.
func TruncateAllPostgresSQL() string {
	return "TRUNCATE " + strings.Join(AllTables, ",") + " RESTART IDENTITY CASCADE"
}

func reserveSQLiteIDs(q Query, table string, highest int64) error {
	if highest <= 0 {
		return nil
	}
	if _, err := q.Exec("insert into sqlite_sequence(name,seq) select ?,? where not exists(select 1 from sqlite_sequence where name=?)", table, highest, table); err != nil {
		return err
	}
	_, err := q.Exec("update sqlite_sequence set seq=? where name=? and seq<?", highest, table, highest)
	return err
}
