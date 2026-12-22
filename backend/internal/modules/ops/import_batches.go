package ops

import (
	"encoding/hex"
	"encoding/json"
	"strings"
	"time"

	"sky-ledger/internal/modules/ledger"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

type importCounts struct {
	imported, skipped, duplicated, undone int32
}

// Import counters are INTEGER on PostgreSQL. Preserve valid details verbatim:
// historical transaction IDs may refer to rows that have since been deleted.
func restoreImportBatch(q db.Query, r httpx.Patch, pending skyReversals) error {
	var id int64
	var source, createdAt, details string
	if r.Decode("id", &id) != nil || r.Decode("source", &source) != nil || !httpx.In(source, "wechat alipay sky") ||
		r.Decode("created_at", &createdAt) != nil || r.Decode("details", &details) != nil {
		return errs.Invalid()
	}
	var counts importCounts
	for key, dest := range map[string]*int32{
		"imported": &counts.imported, "skipped": &counts.skipped, "duplicated": &counts.duplicated, "undone": &counts.undone,
	} {
		if string(r[key]) == "null" || r.Decode(key, dest) != nil || *dest < 0 {
			return errs.Invalid()
		}
	}
	var rows []ledger.ImportBatchLine
	if json.Unmarshal([]byte(details), &rows) != nil || rows == nil || !validBatchLines(source, rows, counts) {
		return errs.Invalid()
	}
	var err error
	if source == "sky" {
		details, err = restoreSkyDetails(q, details, rows, pending)
		if err != nil {
			return err
		}
	}
	_, err = q.Exec(`insert into import_batches(id,source,created_at,imported,skipped,duplicated,undone,details)
		values(?,?,?,?,?,?,?,?)`, id, source, createdAt, counts.imported, counts.skipped, counts.duplicated, counts.undone, details)
	return err
}

func validBatchLines(source string, rows []ledger.ImportBatchLine, want importCounts) bool {
	var got importCounts
	lines, keys, txs := map[int]bool{}, map[string]bool{}, map[int64]bool{}
	for _, r := range rows {
		if r.LineNo <= 0 || lines[r.LineNo] || strings.TrimSpace(r.RowKey) == "" || keys[r.RowKey] {
			return false
		}
		lines[r.LineNo], keys[r.RowKey] = true, true
		if r.TransactionID < 0 || r.OriginalBatchID < 0 || r.CategoryID != nil && *r.CategoryID <= 0 {
			return false
		}
		if r.Status != "imported" && (r.Undone || r.Fingerprint != "" || r.Status != "existing" && r.TransactionID != 0) {
			return false
		}
		// Only a skipped sky conflict records the positive candidate ID.
		// It is historical evidence, never authority to undo or restore.
		if r.SkyMatchID < 0 || (r.SkyMatchID > 0) != (source == "sky" && r.Status == "duplicate") {
			return false
		}
		switch r.Status {
		case "imported":
			if r.TransactionID == 0 || txs[r.TransactionID] || r.AccountID <= 0 || len(r.Fingerprint) != 64 {
				return false
			}
			if _, err := hex.DecodeString(r.Fingerprint); err != nil {
				return false
			}
			txs[r.TransactionID] = true
			got.imported++
			if r.Undone {
				got.undone++
			}
		case "duplicate", "recoverable", "existing":
			if r.Status == "duplicate" && r.AccountID <= 0 || r.Status == "recoverable" && r.OrderID == "" {
				return false
			}
			if source == "sky" && r.Status == "recoverable" {
				return false
			}
			got.skipped++
			got.duplicated++
		case "skipped", "invalid":
			// A rejected input row may contain the bad date, amount or type.
			got.skipped++
			continue
		default:
			return false
		}
		// Old sky duplicates could omit either input. restoreSkyDetails
		// verifies the original JSON and its matching transaction before insert.
		legacy := source == "sky" && r.Status == "existing"
		if r.AccountID < 0 || r.AmountCents < 0 || r.AmountCents == 0 && !legacy || !httpx.In(r.Type, "income expense transfer") {
			return false
		}
		if _, err := httpx.Date(r.OccurredOn, time.DateOnly); err != nil && !(legacy && strings.TrimSpace(r.OccurredOn) == "") {
			return false
		}
		if source == "sky" {
			if r.AccountMatch != "file" || r.OrderID != "" {
				return false
			}
		} else if r.Type == "transfer" || !httpx.In(r.AccountMatch, "auto default manual ambiguous") {
			return false
		}
	}
	return got == want
}
