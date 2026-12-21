package ledger

import (
	"sort"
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
		previous, e := getForUpdate(c.Q, id)
		if e != nil {
			return zero, e
		}
		if e := checkBaseVersion(baseUpdatedAt, previous.UpdatedAt); e != nil {
			return zero, e
		}
		if e := validateOriginalExpenseEdit(c.Q, previous, b); e != nil {
			return zero, e
		}
		old = &previous
		b.ClientKey = previous.ClientKey
		if b.ExternalSource == "" {
			b.ExternalSource = previous.ExternalSource
		}
		if b.ExternalRef == "" {
			b.ExternalRef = previous.ExternalRef
		}
		suspectOfID = previous.SuspectOfID
	} else if !b.ForceDuplicate && b.RefundOfID == nil {
		if suspectOfID, e = detectSuspectDuplicate(c.Q, b); e != nil {
			return zero, e
		}
	}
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
	if e := accounts.LockMany(c.Q, lockIDs...); e != nil {
		return zero, e
	}
	oldUpdatedAt := ""
	if old != nil {
		oldUpdatedAt = old.UpdatedAt
		if e := effect(c, *old, true); e != nil {
			return zero, e
		}
	}
	t, e := persist(c, id, b, suspectOfID, oldUpdatedAt)
	if e != nil {
		return zero, e
	}
	if e = effect(c, t, false); e != nil {
		return zero, e
	}
	if e = validateDebt(c.Q); e != nil {
		return zero, e
	}
	if t.Type == "expense" && !t.ExcludeFromStats && c.Context != nil && c.DB != nil {
		targetDB, now, occ, cat := c.DB, c.Now, t.OccurredOn, t.CategoryID
		c.OnCommit(func() { notifications.TriggerBudgetOver(targetDB, now, occ, cat) })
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

func erase(c *httpx.C, ids []int64) error {
	if len(ids) == 0 {
		return nil
	}
	uniqueIDs := make([]int64, 0, len(ids))
	for _, id := range ids {
		if id <= 0 {
			return errs.Invalid()
		}
		uniqueIDs = append(uniqueIDs, id)
	}
	sort.Slice(uniqueIDs, func(i, j int) bool { return uniqueIDs[i] < uniqueIDs[j] })
	deduped := uniqueIDs[:0]
	for i, id := range uniqueIDs {
		if i > 0 && id == uniqueIDs[i-1] {
			continue
		}
		deduped = append(deduped, id)
	}
	txs := make([]Transaction, 0, len(deduped))
	accountIDs := make([]int64, 0, len(deduped)*2)
	for _, id := range deduped {
		t, e := getForUpdate(c.Q, id)
		if e != nil {
			return e
		}
		txs = append(txs, t)
		accountIDs = append(accountIDs, t.AccountID)
		if t.ToAccountID != nil {
			accountIDs = append(accountIDs, *t.ToAccountID)
		}
	}
	if e := accounts.LockMany(c.Q, accountIDs...); e != nil {
		return e
	}
	for _, t := range txs {
		if e := effect(c, t, true); e != nil {
			return e
		}
		if _, e := c.Q.Exec("update transactions set refund_of_id=null where refund_of_id=?", t.ID); e != nil {
			return e
		}
		res, e := c.Q.Exec("delete from transactions where id=?", t.ID)
		if e != nil {
			return e
		}
		n, e := res.RowsAffected()
		if e != nil {
			return e
		}
		if n == 0 {
			return errs.NotFound("记录不存在")
		}
		if t.ClientKey != "" {
			if _, e = c.Q.Exec("delete from requests where key=?", t.ClientKey); e != nil {
				return e
			}
		}
	}
	return validateDebt(c.Q)
}
