package ledger

import (
	"encoding/json"
	"slices"
	"strconv"
	"strings"

	"sky-ledger/internal/modules/ledger/importer"
	"sky-ledger/internal/modules/ledger/model"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

// A merged or edited transaction can own several bill aliases. A manual entry
// may have no external_ref and still represent an order via a reconciliation.
// Pin these claims at deletion. A batch restore can release or reassign them.
type historyClaim = model.HistoryClaim

func historyClaims(q db.Query, id int64) ([]historyClaim, error) {
	match := "(json_extract(response,'$.id')=? or json_extract(response,'$.manual_id')=?)"
	var arg any = id
	if db.IsPostgres(q) {
		match = "(response::json->>'id'=? or response::json->>'manual_id'=?)"
		arg = strconv.FormatInt(id, 10)
	}
	rows, err := db.Select[historyClaim](q, "select key,response from requests where key=? or ("+importer.OrderKeyFilter+" and "+match+")", importer.ReconciledKey(id), arg, arg)
	// Stable across database collations after a SQLite/PostgreSQL migration.
	slices.SortFunc(rows, func(a, b historyClaim) int { return strings.Compare(a.Key, b.Key) })
	return rows, err
}

func restoreHistoryClaims(q db.Query, target Transaction, expected string) error {
	// A correction can change the external number before deletion. Another
	// posting may now own the original number, even for non-bill sources.
	source, ref := "json_extract(h.before_json,'$.external_source')", "json_extract(h.before_json,'$.external_ref')"
	if db.IsPostgres(q) {
		source, ref = "(h.before_json::json->>'external_source')", "(h.before_json::json->>'external_ref')"
	}
	var reassigned bool
	if err := q.QueryRow(`select exists(select 1 from transaction_history h
		join transactions t on t.external_source=`+source+" and t.external_ref="+ref+`
		where h.transaction_id=? and t.external_ref<>'' and t.id<>?)`, target.ID, target.ID).Scan(&reassigned); err != nil {
		return err
	}
	if reassigned {
		return historyOrderConflict()
	}
	claims, err := historyClaims(q, target.ID)
	if err != nil {
		return err
	}
	if digest(claims) != expected {
		return historyOrderConflict()
	}
	for _, row := range claims {
		if row.Key == importer.ReconciledKey(target.ID) {
			continue
		}
		source, order := "wechat", strings.TrimPrefix(row.Key, "bill:wx:")
		if strings.HasPrefix(row.Key, importer.MergeKeyPrefix) {
			var m importer.OrderMarker
			if json.Unmarshal([]byte(row.Response), &m) != nil || importer.MergedOrderKey(m.Source, m.Ref) != row.Key {
				return historyOrderConflict()
			}
			source, order = m.Source, m.Ref
		} else if strings.HasPrefix(row.Key, "bill:ali:") {
			source, order = "alipay", strings.TrimPrefix(row.Key, "bill:ali:")
		}
		state, err := importer.LookupOrder(q, source, order)
		if err != nil {
			return err
		}
		if state.LiveID > 0 {
			return historyOrderConflict()
		}
		// Once a user explicitly restores a reconciled manual transaction, the
		// batch must see the order as live, even though external_ref is blank.
		if state.Dedup == "manual" && state.ManualID == target.ID {
			state.ID, state.CreatedAt = target.ID, target.CreatedAt
			raw, err := json.Marshal(state.OrderMarker)
			if err != nil {
				return err
			}
			if _, err = q.Exec("update requests set response=? where key=?", string(raw), row.Key); err != nil {
				return err
			}
		}
	}
	return nil
}

func historyOrderConflict() error {
	return errs.Conflict("原订单或手记已被其他流水认领，请核对导入批次")
}

func checkHistoryKeys(q db.Query, target Transaction) error {
	if target.ClientKey != "" {
		var used bool
		if err := q.QueryRow("select exists(select 1 from transactions where client_key=? and id<>?)", target.ClientKey, target.ID).Scan(&used); err != nil {
			return err
		}
		if used {
			return historyOrderConflict()
		}
	}
	if target.ExternalRef == "" {
		return nil
	}
	if httpx.In(target.ExternalSource, "wechat alipay") {
		state, err := importer.LookupOrder(q, target.ExternalSource, target.ExternalRef)
		if err != nil {
			return err
		}
		if state.LiveID > 0 && state.LiveID != target.ID || state.ID > 0 && state.ID != target.ID ||
			state.Dedup == "manual" || state.CreatedAt != "" && state.CreatedAt != target.CreatedAt {
			return historyOrderConflict()
		}
	}
	existing, found, err := FindByDedupKey(q, "", target.ExternalSource, target.ExternalRef)
	if err != nil {
		return err
	}
	if found && existing.ID != target.ID {
		return historyOrderConflict()
	}
	return nil
}
