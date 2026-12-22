package ledger

import (
	"time"

	"sky-ledger/internal/modules/accounts"
	"sky-ledger/internal/modules/notifications"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

func effect(c *httpx.C, t Transaction, reverse bool) error {
	n := t.AmountCents
	if t.Type != "income" {
		n = -n
	}
	l := accounts.Log{TransactionID: &t.ID, Type: t.Type, OccurredOn: t.OccurredOn, Remark: t.Remark, CategoryName: t.CategoryName, CategoryIcon: t.CategoryIcon}
	if reverse {
		n = -n
		l.Type = "reversal"
	}
	if e := accounts.Post(c, t.AccountID, n, l); e != nil {
		return e
	}
	if t.ToAccountID != nil {
		return accounts.Post(c, *t.ToAccountID, -n, l)
	}
	return nil
}

// A settled purchase can temporarily put debt below zero during reversal.
func validateDebt(q db.Query) error {
	var invalid bool
	if e := q.QueryRow("select exists(select 1 from accounts where type in ('credit','loan') and balance_cents<0)").Scan(&invalid); e != nil {
		return e
	}
	if invalid {
		return errs.BadRequest("负债余额不能为负")
	}
	return nil
}

func write(c *httpx.C, id int64, b Input) (Transaction, error) {
	return writeWithBase(c, id, b, b.BaseUpdatedAt)
}

func writeWithBase(c *httpx.C, id int64, b Input, baseUpdatedAt string) (Transaction, error) {
	return writeVersion(c, id, b, baseUpdatedAt, nil)
}

// LockPostingAccounts locks the accounts affected by a posting and any
// reversal of its previous version in ascending ID order.
func LockPostingAccounts(q db.Query, b Input, old *Transaction) error {
	lockIDs := []int64{b.AccountID}
	if b.ToAccountID != nil {
		lockIDs = append(lockIDs, *b.ToAccountID)
	}
	if old != nil {
		lockIDs = append(lockIDs, old.AccountID)
		if old.ToAccountID != nil {
			lockIDs = append(lockIDs, *old.ToAccountID)
		}
	}
	return accounts.LockMany(q, lockIDs...)
}

const activePostingAccountsKey = "ledger.requireActivePostingAccounts"

// RequireActivePostingAccounts restricts new ordinary entries for this request.
func RequireActivePostingAccounts(c *httpx.C) {
	c.Set(activePostingAccountsKey, true)
}

func checkNewPostingAccounts(c *httpx.C, b Input) error {
	if b.RefundOfID != nil || c.Context == nil || !c.GetBool(activePostingAccountsKey) {
		return nil
	}
	var archived bool
	if err := c.Q.QueryRow("select exists(select 1 from accounts where id in (?,?) and is_archived<>0)",
		b.AccountID, b.ToAccountID).Scan(&archived); err != nil {
		return err
	}
	if archived {
		return errs.Conflict("所选账户已归档，请刷新后重新选择账户")
	}
	return nil
}

// target is provided only by server-side history replay. id == 0 restores a
// deleted transaction, using the ordinary creation and balance checks.
func writeVersion(c *httpx.C, id int64, b Input, baseUpdatedAt string, target *Transaction) (Transaction, error) {
	var zero Transaction
	if b.AmountCents <= 0 || b.AccountID <= 0 || !httpx.In(b.Type, "expense income transfer") {
		return zero, errs.Invalid()
	}
	if _, e := httpx.Date(b.OccurredOn, time.DateOnly); e != nil {
		return zero, e
	}
	var e error
	if b.ClientKey, e = validateSyncKey(b.ClientKey); e != nil {
		return zero, e
	}
	if b.ExternalRef, e = validateSyncKey(b.ExternalRef); e != nil {
		return zero, e
	}
	if b.ExternalSource, e = normalizeExternalSource(b.ExternalSource); e != nil {
		return zero, e
	}
	if id == 0 && target == nil {
		for _, hook := range ledgerCreateHooks {
			if e = hook(c, &b); e != nil {
				return zero, e
			}
		}
	}
	// validateRefundInput locks the destination expense. When editing an
	// older refund, acquire its row first to match batch and relink ordering.
	var previous Transaction
	if id > 0 && b.Type == "income" && b.RefundOfID != nil && id < *b.RefundOfID {
		if previous, e = getForUpdate(c.Q, id); e != nil {
			return zero, e
		}
	}
	if e = validateRefundInput(c.Q, id, &b); e != nil {
		return zero, e
	}
	if b.Type == "transfer" {
		if b.ToAccountID == nil || *b.ToAccountID <= 0 || *b.ToAccountID == b.AccountID {
			return zero, errs.Invalid()
		}
		b.CategoryID = nil
	} else {
		b.ToAccountID = nil
		if b.CategoryID != nil {
			var typ string
			if e := c.Q.QueryRow("select type from categories where id=?", *b.CategoryID).Scan(&typ); e != nil {
				return zero, e
			}
			if typ != b.Type {
				return zero, errs.Invalid()
			}
		}
	}
	if b.Tags == nil {
		b.Tags = Tags{}
	}
	var old *Transaction
	var suspectOfID *int64
	if id != 0 {
		if previous.ID == 0 {
			if previous, e = getForUpdate(c.Q, id); e != nil {
				return zero, e
			}
		}
		if e := checkBaseVersion(baseUpdatedAt, previous.UpdatedAt); e != nil {
			return zero, e
		}
		if e := validateOriginalExpenseEdit(c.Q, previous, b); e != nil {
			return zero, e
		}
		old = &previous
		b.ClientKey = previous.ClientKey
		if target == nil && b.ExternalSource == "" {
			b.ExternalSource = previous.ExternalSource
		}
		if target == nil && b.ExternalRef == "" {
			b.ExternalRef = previous.ExternalRef
		}
		suspectOfID = previous.SuspectOfID
	} else if target != nil {
		suspectOfID = target.SuspectOfID
	} else if !b.ForceDuplicate && b.RefundOfID == nil {
		if suspectOfID, e = detectSuspectDuplicate(c.Q, b); e != nil {
			return zero, e
		}
	}
	if e := LockPostingAccounts(c.Q, b, old); e != nil {
		return zero, e
	}
	// Replays have already returned. Read both accounts under the posting locks.
	if id == 0 && target == nil {
		if e := checkNewPostingAccounts(c, b); e != nil {
			return zero, e
		}
	}
	if old != nil {
		if e := effect(c, *old, true); e != nil {
			return zero, e
		}
	}
	t, e := persistVersion(c, old, b, suspectOfID, target)
	if e != nil {
		return zero, e
	}
	if e = effect(c, t, false); e != nil {
		return zero, e
	}
	if e = validateDebt(c.Q); e != nil {
		return zero, e
	}
	if t.Type == "expense" && !t.ExcludeFromStats {
		var ids []int64
		if t.CategoryID != nil {
			ids = []int64{*t.CategoryID}
		}
		if e = notifications.QueueBudgetCheck(c, t.OccurredOn, true, ids); e != nil {
			return zero, e
		}
	}
	return t, nil
}

// CreateWithKey inserts a transaction with optional idempotency-key or external_ref deduplication.
func CreateWithKey(c *httpx.C, b Input, key string) (Transaction, error) {
	tx, _, err := CreateWithDedup(c, b, key)
	return tx, err
}

func save(c *httpx.C) (any, error) {
	key, err := validateSyncKey(c.GetHeader("Idempotency-Key"))
	if err != nil {
		return nil, err
	}
	b, e := httpx.Bind[Input](c)
	if e != nil {
		return nil, e
	}
	if c.ID == 0 {
		return CreateWithKey(c, b, key)
	}
	return writeWithBase(c, c.ID, b, expectedUpdatedAt(c, b.BaseUpdatedAt))
}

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
