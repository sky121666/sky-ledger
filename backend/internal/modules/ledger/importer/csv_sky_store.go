package importer

import (
	"crypto/sha512"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"strconv"
	"strings"

	"sky-ledger/internal/platform/db"
)

// Longer than any client idempotency key and outside the platform bill
// namespaces. The file's origin alone is never evidence of a local posting.
func (r parsedCSVRow) skyKey() string {
	if len(r.origin) != 64 || r.txID == "" {
		return ""
	}
	if _, err := hex.DecodeString(r.origin); err != nil {
		return ""
	}
	return fmt.Sprintf("csv:sky:%x", sha512.Sum512([]byte(r.origin+"|"+r.txID)))
}

type skyReceipt struct {
	ID            int64  `json:"sky_transaction_id"`
	CreatedAt     string `json:"created_at"`
	Fingerprint   string `json:"fingerprint"`
	SourceParent  string `json:"source_parent,omitempty"`
	SourceContent string `json:"source_content,omitempty"`
}

// Keep the newest receipt in the original JSON object. Earlier versions
// remain usable if a later posting is edited, deleted or undone.
type skyReceiptHistory struct {
	skyReceipt
	Previous []skyReceipt `json:"previous,omitempty"`
}

// Keep each query under SQLite's traditional bind limit. The current book
// scopes requests and transactions, including when both book IDs are "main".
const skyChunk = 400

func skyParams(n int) string {
	return strings.Repeat("?,", n-1) + "?"
}

func skyReceipts(q db.Query, rows []parsedCSVRow) (map[string][]skyReceipt, error) {
	out := map[string][]skyReceipt{}
	keys := []any{}
	for _, r := range rows {
		if key := r.skyKey(); key != "" {
			keys = append(keys, key)
		}
	}
	for len(keys) > 0 {
		n := min(skyChunk, len(keys))
		claims, err := db.Select[HistoryClaim](q, "select key,response from requests where key in ("+skyParams(n)+")", keys[:n]...)
		if err != nil {
			return nil, err
		}
		for _, claim := range claims {
			var history skyReceiptHistory
			if json.Unmarshal([]byte(claim.Response), &history) != nil {
				continue
			}
			for _, receipt := range append([]skyReceipt{history.skyReceipt}, history.Previous...) {
				if receipt.ID > 0 && receipt.CreatedAt != "" && len(receipt.Fingerprint) == 64 {
					out[claim.Key] = append(out[claim.Key], receipt)
				}
			}
		}
		keys = keys[n:]
	}
	return out, nil
}

func saveSkyReceipts(q db.Query, lines []ImportBatchLine) error {
	args := []any{}
	for i := range lines {
		line := &lines[i]
		if line.Status != "imported" || line.skyKey == "" {
			continue
		}
		raw, err := json.Marshal(skyReceiptHistory{
			skyReceipt: skyReceipt{
				ID: line.TransactionID, CreatedAt: line.created.CreatedAt, Fingerprint: line.Fingerprint,
				SourceParent: line.skySourceParent, SourceContent: line.skySourceContent,
			},
			Previous: line.skyPrevious,
		})
		if err != nil {
			return err
		}
		args = append(args, line.skyKey, string(raw))
	}
	for len(args) > 0 {
		n := min(skyChunk*2, len(args))
		values := strings.Repeat("(?,?),", n/2-1) + "(?,?)"
		if _, err := q.Exec("insert into requests(key,response) values "+values+" on conflict(key) do update set response=excluded.response", args[:n]...); err != nil {
			return err
		}
		args = args[n:]
	}
	return nil
}

// Restrict both the ID and date lookups to indexed values in this file. Keep
// each live transaction once even when both queries or multiple chunks hit it.
func skyTransactions(q db.Query, rows []parsedCSVRow, receipts map[string][]skyReceipt) (map[int64]Transaction, error) {
	ids, days := map[int64]bool{}, map[string]bool{}
	for _, row := range rows {
		if row.txID == "" {
			continue
		}
		if id, err := strconv.ParseInt(row.txID, 10, 64); err == nil && id > 0 && row.origin != "" {
			ids[id] = true
		}
		for _, receipt := range receipts[row.skyKey()] {
			ids[receipt.ID] = true
		}
		days[row.input.OccurredOn] = true
	}
	out := map[int64]Transaction{}
	load := func(column string, values []any) error {
		for len(values) > 0 {
			n := min(skyChunk, len(values))
			query := `select t.*,a.name account_name,coalesce(k.name,'') category_name
				from transactions t join accounts a on a.id=t.account_id
				left join transactions orig on orig.id=t.refund_of_id
				left join categories k on k.id=coalesce(t.category_id,orig.category_id)
				where ` + column + " in (" + skyParams(n) + ")"
			txs, err := db.Select[Transaction](q, query, values[:n]...)
			if err != nil {
				return err
			}
			for _, t := range txs {
				out[t.ID] = t
			}
			values = values[n:]
		}
		return nil
	}
	var idArgs, dayArgs []any
	for id := range ids {
		idArgs = append(idArgs, id)
	}
	for day := range days {
		dayArgs = append(dayArgs, day)
	}
	if err := load("t.id", idArgs); err != nil {
		return nil, err
	}
	return out, load("t.occurred_on", dayArgs)
}
