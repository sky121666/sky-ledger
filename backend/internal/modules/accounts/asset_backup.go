package accounts

import (
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

// ValidateAssetsBackup replays the same cost and rounding rules used on write.
// Historical accounts may have been renamed, retyped or archived since posting.
func ValidateAssetsBackup(q db.Query) error {
	rates, e := assetRates(q)
	if e != nil {
		return e
	}
	for _, r := range rates {
		if !r.valid() || r.Version < 1 || r.Version > assetMax {
			return errs.Invalid()
		}
	}
	ids, e := db.Select[Account](q, `select account_id as id from asset_fx union select account_id as id from asset_events`)
	if e != nil {
		return e
	}
	transactions := map[int64]bool{}
	logs := map[int64]bool{}
	check := func(order assetOrder, l assetLinks, m AssetPosting) error {
		if (l.TransactionID != nil) != (m.Amount != 0) || (l.AdjustmentID != nil) != (m.Adjustment != 0) {
			return errs.Invalid()
		}
		if l.TransactionID != nil {
			id := *l.TransactionID
			if transactions[id] {
				return errs.Invalid()
			}
			transactions[id] = true
			var ok bool
			to := int64(0)
			if m.ToAccountID != nil {
				to = *m.ToAccountID
			}
			e := q.QueryRow(`select exists(select 1 from transactions where id=? and type=? and amount_cents=? and account_id=?
				and coalesce(to_account_id,0)=? and occurred_on=? and refund_of_id is null and created_at=?)`,
				id, m.Type, m.Amount, m.AccountID, to, order.OccurredOn, l.CreatedAt).Scan(&ok)
			if e != nil {
				return e
			}
			if !ok {
				return errs.Invalid()
			}
		}
		if l.AdjustmentID != nil {
			id := *l.AdjustmentID
			if logs[id] {
				return errs.Invalid()
			}
			logs[id] = true
			var ok bool
			e := q.QueryRow(`select exists(select 1 from account_logs where id=? and type='adjustment' and account_id=?
				and transaction_id is null and delta_cents=? and occurred_on=? and created_at=?)`,
				id, order.AccountID, m.Adjustment, order.OccurredOn, l.CreatedAt).Scan(&ok)
			if e != nil {
				return e
			}
			if !ok {
				return errs.Invalid()
			}
		}
		return nil
	}
	for _, a := range ids {
		if _, e := loadAssetBook(q, a.ID, check); e != nil {
			return e
		}
	}
	return nil
}

// AssetLinked is used inside the ledger guard while holding the transaction row.
func AssetLinked(c *httpx.C, id int64) (bool, error) {
	var linked bool
	e := c.Q.QueryRow(`select exists(select 1 from asset_fx where transaction_id=?)
	or exists(select 1 from asset_events where transaction_id=?)`, id, id).Scan(&linked)
	return linked, e
}
