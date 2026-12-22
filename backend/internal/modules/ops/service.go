package ops

import (
	"encoding/json"
	"maps"
	"slices"
	"strings"
	"time"

	"sky-ledger/internal/modules/inventory"
	"sky-ledger/internal/modules/notifications"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

type pendingTxLink struct {
	id          int64
	refundOfID  *int64
	suspectOfID *int64
}

func parseOptionalID(raw json.RawMessage) (*int64, error) {
	if len(raw) == 0 || string(raw) == "null" {
		return nil, nil
	}
	var id int64
	if err := json.Unmarshal(raw, &id); err != nil || id <= 0 {
		return nil, errs.Invalid()
	}
	return &id, nil
}

func replace(q db.Query, b backup) (map[string]int, error) {
	if err := validateArchive(b); err != nil {
		return nil, err
	}
	if err := lockBusiness(q); err != nil {
		return nil, err
	}
	if err := validateChannelTargets(q, b.NotificationChannels); err != nil {
		return nil, err
	}
	if err := clearExtensions(q); err != nil {
		return nil, err
	}
	keys, e := db.Select[secret](q, "select id,base_url,api_key from providers")
	if e != nil {
		return nil, e
	}
	if _, e = q.Exec("delete from duplicate_ignore_rules"); e != nil {
		return nil, e
	}
	if _, e = q.Exec("delete from inventory_images"); e != nil {
		return nil, e
	}
	if _, e = q.Exec("delete from sync_operations"); e != nil {
		return nil, e
	}
	for i := len(tables) - 1; i >= 0; i-- {
		if _, e = q.Exec("delete from " + tables[i]); e != nil {
			return nil, e
		}
	}
	counts := map[string]int{}
	for _, t := range tables {
		rows := b.Data[t]
		if rows == nil {
			return nil, errs.Invalid()
		}
		fields, e := columns(q, t)
		if e != nil {
			return nil, e
		}
		names := strings.Join(fields, " ")
		var links []pendingTxLink
		txIDs := map[int64]bool{}
		for _, r := range rows {
			if e = validate(t, r, fields); e != nil {
				return nil, e
			}
			if t == "import_batches" {
				if e = restoreImportBatch(q, r); e != nil {
					return nil, e
				}
				continue
			}
			var origRefund, origSuspect json.RawMessage
			if t == "transactions" {
				idPtr, err := parseOptionalID(r["id"])
				if err != nil || idPtr == nil {
					return nil, errs.Invalid()
				}
				refID, err := parseOptionalID(r["refund_of_id"])
				if err != nil {
					return nil, err
				}
				susID, err := parseOptionalID(r["suspect_of_id"])
				if err != nil {
					return nil, err
				}
				txIDs[*idPtr] = true
				if refID != nil || susID != nil {
					links = append(links, pendingTxLink{id: *idPtr, refundOfID: refID, suspectOfID: susID})
					origRefund, origSuspect = r["refund_of_id"], r["suspect_of_id"]
					r["refund_of_id"] = json.RawMessage("null")
					r["suspect_of_id"] = json.RawMessage("null")
				}
			}
			if _, e = r.Save(q, t, 0, names); e != nil {
				return nil, e
			}
			if origRefund != nil {
				r["refund_of_id"] = origRefund
			}
			if origSuspect != nil {
				r["suspect_of_id"] = origSuspect
			}
		}
		for _, link := range links {
			if (link.refundOfID != nil && !txIDs[*link.refundOfID]) || (link.suspectOfID != nil && !txIDs[*link.suspectOfID]) {
				return nil, errs.Invalid()
			}
			if _, e = q.Exec("update transactions set refund_of_id=?,suspect_of_id=? where id=?", link.refundOfID, link.suspectOfID, link.id); e != nil {
				return nil, e
			}
		}
		counts[t] = len(rows)
	}
	// Restore history only after all transactions and their references are
	// present. Direct SQL bypasses the ledger's create/update/delete hooks.
	if e = restoreExtensions(q, b.Data, counts); e != nil {
		return nil, e
	}
	if b.DuplicateIgnoreRules != nil {
		for _, r := range b.DuplicateIgnoreRules {
			r.Remark = strings.ToLower(strings.TrimSpace(r.Remark))
			if r.ID <= 0 || !httpx.In(r.Type, "expense income transfer") || r.AmountCents <= 0 {
				return nil, errs.Invalid()
			}
			if _, err := time.Parse(time.RFC3339, r.CreatedAt); err != nil {
				return nil, errs.Invalid()
			}
			if r.Remark != "" {
				if r.AccountID != 0 {
					return nil, errs.Invalid()
				}
			} else {
				if r.AccountID <= 0 {
					return nil, errs.Invalid()
				}
				var exists bool
				if err := q.QueryRow("select exists(select 1 from accounts where id=?)", r.AccountID).Scan(&exists); err != nil {
					return nil, err
				}
				if !exists {
					return nil, errs.Invalid()
				}
			}
			result, err := q.Exec("insert into duplicate_ignore_rules(id,type,account_id,amount_cents,remark,created_at) values(?,?,?,?,?,?) on conflict do nothing", r.ID, r.Type, r.AccountID, r.AmountCents, r.Remark, r.CreatedAt)
			if err != nil {
				return nil, err
			}
			if n, err := result.RowsAffected(); err != nil {
				return nil, err
			} else if n != 1 {
				return nil, errs.Invalid()
			}
		}
		counts["duplicate_ignore_rules"] = len(b.DuplicateIgnoreRules)
	}
	for _, img := range b.Images {
		data, mime, sum, err := inventory.DecodeImage(img.Data)
		if err != nil {
			return nil, err
		}
		if _, e = q.Exec("insert into inventory_images(item_id,mime_type,sha256,data,updated_at) values(?,?,?,?,?)", img.ItemID, mime, sum, data, img.UpdatedAt); e != nil {
			return nil, e
		}
	}
	if b.NotificationChannels != nil {
		if e = notifications.RestoreBackupChannels(q, b.NotificationChannels); e != nil {
			return nil, e
		}
		counts["notification_channels"] = len(b.NotificationChannels)
	}
	for _, p := range keys {
		if _, e = q.Exec("update providers set api_key=? where id=? and base_url=?", p.APIKey, p.ID, p.BaseURL); e != nil {
			return nil, e
		}
	}
	if e = checkBalances(q); e != nil {
		return nil, e
	}
	if e = db.ResetBusinessSequences(q, slices.Collect(maps.Keys(counts))); e != nil {
		return nil, e
	}
	return counts, nil
}
