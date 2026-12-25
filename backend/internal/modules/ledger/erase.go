package ledger

import (
	"sky-ledger/internal/modules/accounts"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

// All transaction rows must already be locked. Linked refunds must be
// explicitly moved or deleted first, never detached by ON DELETE SET NULL.
func eraseLocked(c *httpx.C, txs []Transaction) error {
	return eraseWithHistory(c, txs, "delete")
}

func eraseWithHistory(c *httpx.C, txs []Transaction, action string) error {
	if len(txs) == 0 {
		return nil
	}
	if e := sweepHistory(c); e != nil {
		return e
	}
	if e := prepareLedgerDeletion(c, txs); e != nil {
		return e
	}
	accountIDs := make([]int64, 0, len(txs)*2)
	for _, t := range txs {
		accountIDs = append(accountIDs, t.AccountID)
		if t.ToAccountID != nil {
			accountIDs = append(accountIDs, *t.ToAccountID)
		}
	}
	if e := accounts.LockMany(c.Q, accountIDs...); e != nil {
		return e
	}
	for _, t := range txs {
		res, e := c.Q.Exec("delete from transactions where id=? and not exists(select 1 from transactions where refund_of_id=?)", t.ID, t.ID)
		if e != nil {
			return e
		}
		n, e := res.RowsAffected()
		if e != nil {
			return e
		}
		if n == 0 {
			return errs.Conflict("原支出有关联退款或报销，请联网打开原支出并确认处理方式")
		}
		if e = appendHistory(c, action, &t, nil); e != nil {
			return e
		}
		if e = appendTxSync(c, "delete", t); e != nil {
			return e
		}
		if e = effect(c, t, true); e != nil {
			return e
		}
		if t.ClientKey != "" {
			if _, e = c.Q.Exec("delete from requests where key=?", t.ClientKey); e != nil {
				return e
			}
		}
	}
	return validateDebt(c.Q)
}
