package ops

import (
	"encoding/json"
	"math"
	"slices"
	"strings"
	"time"

	"sky-ledger/internal/modules/accounts"
	"sky-ledger/internal/modules/budgets"
	"sky-ledger/internal/modules/inventory"
	"sky-ledger/internal/modules/ledger"
	"sky-ledger/internal/modules/liabilities"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

// Database and migration metadata are the only sources of SQL identifiers.
// Never infer a table, column, value type or insert order from backup JSON.
type archiveColumn struct {
	Name     string `json:"name"`
	Kind     string `json:"kind"`
	Optional bool   `json:"optional"`
}

func extensionColumns(q db.Query, table string) ([]archiveColumn, error) {
	sql := `select name,lower(type) as kind,("notnull"=0 and pk=0) as optional
		from pragma_table_info(?) order by cid`
	if db.IsPostgres(q) {
		sql = `select column_name as name,data_type as kind,(is_nullable='YES') as optional
			from information_schema.columns where table_schema=current_schema() and table_name=? order by ordinal_position`
	}
	cols, err := db.Select[archiveColumn](q, sql, table)
	if err != nil {
		return nil, err
	}
	if len(cols) == 0 {
		return nil, errs.Internal("备份表结构异常")
	}
	return cols, nil
}

func (col archiveColumn) value(raw json.RawMessage) (any, error) {
	if len(raw) == 0 {
		return nil, errs.Invalid()
	}
	if string(raw) == "null" {
		if col.Optional {
			return nil, nil
		}
		return nil, errs.Invalid()
	}
	k := col.Name
	switch col.Kind {
	case "text":
		var s string
		if json.Unmarshal(raw, &s) != nil || strings.ContainsRune(s, 0) {
			return nil, errs.Invalid()
		}
		if strings.HasSuffix(k, "_at") && (s != "" || httpx.In(k, "created_at updated_at recorded_at")) {
			if _, err := time.Parse(time.RFC3339, s); err != nil {
				return nil, errs.Invalid()
			}
		}
		if strings.HasSuffix(k, "_on") && s != "" {
			if _, err := httpx.Date(s, time.DateOnly); err != nil {
				return nil, err
			}
		}
		return s, nil
	case "integer", "bigint":
		if isFlag(k) {
			var b bool
			if json.Unmarshal(raw, &b) != nil {
				return nil, errs.Invalid()
			}
			return b, nil
		}
		var n int64
		if json.Unmarshal(raw, &n) != nil {
			return nil, errs.Invalid()
		}
		if k == "id" {
			// INTEGER PRIMARY KEY AUTOINCREMENT on SQLite, BIGSERIAL on Postgres.
			if n <= 0 || n == math.MaxInt64 {
				return nil, errs.Invalid()
			}
		} else if col.Kind == "integer" && (n < math.MinInt32 || n > math.MaxInt32) {
			return nil, errs.Invalid()
		}
		return n, nil
	}
	return nil, errs.Internal("备份列类型异常")
}

func restoreExtensions(q db.Query, data dataSet, counts map[string]int) error {
	for _, table := range db.BusinessTablesV8() {
		rows := data[table]
		counts[table] = len(rows)
		if len(rows) == 0 {
			continue
		}
		cols, err := extensionColumns(q, table)
		if err != nil {
			return err
		}
		names := make([]string, len(cols))
		hasSyncUID := false
		for i, col := range cols {
			names[i] = col.Name
			if col.Name == "sync_uid" {
				hasSyncUID = true
			}
		}
		stmt := "insert into " + table + "(" + strings.Join(names, ",") + ") values(" + strings.Repeat("?,", len(cols)-1) + "?)"
		args := make([]any, len(cols))
		for _, row := range rows {
			if hasSyncUID && (row["sync_uid"] == nil || string(row["sync_uid"]) == "null") {
				_ = row.Set("sync_uid", "")
			}
			if len(row) != len(cols) {
				return errs.Invalid()
			}
			for i, col := range cols {
				if args[i], err = col.value(row[col.Name]); err != nil {
					return err
				}
			}
			if _, err = q.Exec(stmt, args...); err != nil {
				return err
			}
		}
	}
	for _, check := range []func(db.Query) error{
		accounts.ValidateAssetsBackup,
		ledger.ValidateBankBackup,
		liabilities.ValidateCardsBackup,
		ledger.ValidateFilesBackup,
		ledger.ValidateHistory,
		budgets.ValidatePlansBackup,
		ledger.ValidateRulesBackup,
		ledger.ValidateSharingBackup,
		inventory.ValidateShoppingBackup,
		ledger.ValidateSplitsBackup,
	} {
		if err := check(q); err != nil {
			return err
		}
	}
	return nil
}

// Queued payloads belong to the outgoing data and its recipients. Discard
// them only inside the same transaction that replaces or clears that data.
func prepareReplacement(q db.Query) error {
	if _, err := q.Exec("delete from notification_jobs"); err != nil {
		return err
	}
	if err := db.RotateImportRevision(q); err != nil {
		return err
	}
	if err := db.RotateSyncEpoch(q); err != nil {
		return err
	}
	for _, table := range slices.Backward(db.BusinessTablesV8()) {
		if _, err := q.Exec("delete from " + table); err != nil {
			return err
		}
	}
	return nil
}
