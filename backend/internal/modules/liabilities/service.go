package liabilities

import (
	"math"
	"time"

	"sky-ledger/internal/modules/accounts"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

func save(c *httpx.C, t string) (any, error) {
	b, e := httpx.Bind[httpx.Patch](c)
	if e != nil {
		return nil, e
	}
	fields, total, date := "direction counterparty principal_cents remaining_cents due_date status note", "principal_cents", "due_date"
	if t == "plans" {
		fields = "name account_id total_cents remaining_cents installment_cents total_periods paid_periods due_day next_due_date status note"
		total, date = "total_cents", "next_due_date"
		if c.ID != 0 {
			if e = preparePlanEdit(c, b); e != nil {
				return nil, e
			}
		}
	}
	if b[date] != nil {
		var s string
		if b.Decode(date, &s) != nil {
			return nil, errs.Invalid()
		}
		if s != "" {
			d, e := httpx.Date(s, time.DateOnly)
			if e != nil {
				return nil, e
			}
			if c.ID == 0 && t == "plans" && b["due_day"] == nil {
				if e = b.Set("due_day", d.Day()); e != nil {
					return nil, e
				}
			}
		}
	}
	explicitRemaining := b["remaining_cents"] != nil
	if c.ID == 0 && !explicitRemaining {
		b["remaining_cents"] = b[total]
	}
	id, e := b.Save(c.Q, t, c.ID, fields)
	if e != nil {
		return nil, e
	}
	if t == "plans" {
		p, e := plan(c.Q, id)
		if e != nil {
			return nil, e
		}
		if p.TotalCents <= 0 || p.InstallmentCents <= 0 || p.DueDay < 1 || p.DueDay > 31 || !httpx.In(p.Status, "active paid") {
			return nil, errs.Invalid()
		}
		p.Schedule = p.Recount()
		if p.RemainingCents == 0 {
			p.Status = "paid"
		}
		p, e = persistProgress(c, p)
		if e != nil {
			return nil, e
		}
		uid, e := db.EnsureSyncUID(c.Q, "plans", p.ID)
		if e != nil {
			return nil, e
		}
		p.SyncUID = uid
		if e = appendLiabilitySync(c, "liabilities", p.ID, uid, "upsert", p); e != nil {
			return nil, e
		}
		return p, nil
	}
	l, e := lending(c.Q, id)
	if e != nil {
		return nil, e
	}
	l, e = syncLendingStatus(c, b, explicitRemaining, l)
	if e != nil {
		return nil, e
	}
	uid, e := db.EnsureSyncUID(c.Q, "lendings", l.ID)
	if e != nil {
		return nil, e
	}
	l.SyncUID = uid
	if e = appendLiabilitySync(c, "lendings", l.ID, uid, "upsert", l); e != nil {
		return nil, e
	}
	return l, nil
}

// An edit to the original principal must not create a fictitious repayment.
// Preserve the corrected date unless the editor explicitly replaced it.
func preparePlanEdit(c *httpx.C, b httpx.Patch) error {
	old, e := planForUpdate(c.Q, c.ID)
	if e != nil {
		return e
	}
	if b["total_cents"] != nil && b["remaining_cents"] == nil {
		var total int64
		paid := old.TotalCents - old.RemainingCents
		if b.Decode("total_cents", &total) != nil || total <= 0 || total < paid {
			return errs.Invalid()
		}
		if e = b.Set("remaining_cents", total-paid); e != nil {
			return e
		}
		if old.RemainingCents == 0 && total > paid && b["status"] == nil {
			if e = b.Set("status", "active"); e != nil {
				return e
			}
		}
	}
	if b["next_due_date"] == nil {
		if date := old.Current().NextDueDate; date != old.NextDueDate {
			return b.Set("next_due_date", date)
		}
	}
	return nil
}

func persistProgress(c *httpx.C, p Plan) (Plan, error) {
	if p.TotalPeriods > math.MaxInt32 {
		return Plan{}, errs.Invalid()
	}
	_, e := c.Q.Exec(`update plans set total_periods=?,paid_periods=?,remaining_cents=?,status=?,next_due_date=? where id=?`,
		p.TotalPeriods, p.PaidPeriods, p.RemainingCents, p.Status, p.NextDueDate, p.ID)
	return p, e
}

func pay(c *httpx.C, b Payment) (any, error) {
	p, e := planForUpdate(c.Q, c.ID)
	if e != nil {
		return nil, e
	}
	n := b.AmountCents
	if p.Status != "active" {
		return nil, errs.Invalid()
	}
	p.Schedule, e = p.Pay(n)
	if e != nil {
		return nil, e
	}
	lockIDs := []int64{b.FromAccountID}
	if p.AccountID != nil {
		lockIDs = append(lockIDs, *p.AccountID)
	}
	if e = accounts.LockMany(c.Q, lockIDs...); e != nil {
		return nil, e
	}
	log := accounts.Log{Type: "payment", OccurredOn: b.OccurredOn, Remark: b.Remark}
	if e = accounts.Post(c, b.FromAccountID, -n, log); e != nil {
		return nil, e
	}
	if p.AccountID != nil {
		a, e := accounts.Get(c.Q, *p.AccountID)
		if e != nil {
			return nil, e
		}
		if accounts.Debt(a.Type) {
			if a.ID == b.FromAccountID {
				return nil, errs.Invalid()
			}
			if e = accounts.Post(c, a.ID, n, log); e != nil {
				return nil, e
			}
		}
	}
	if p.RemainingCents == 0 {
		p.Status = "paid"
	}
	p, e = persistProgress(c, p)
	if e != nil {
		return nil, e
	}
	uid, e := db.EnsureSyncUID(c.Q, "plans", p.ID)
	if e != nil {
		return nil, e
	}
	p.SyncUID = uid
	if e = appendLiabilitySync(c, "liabilities", p.ID, uid, "upsert", p); e != nil {
		return nil, e
	}
	return p, nil
}

func syncLendingStatus(c *httpx.C, b httpx.Patch, explicitRemaining bool, l Lending) (Lending, error) {
	if l.PrincipalCents <= 0 || l.RemainingCents < 0 || !httpx.In(l.Status, "open settled") {
		return Lending{}, errs.Invalid()
	}
	hasStatus := b["status"] != nil
	origStatus, origRemaining := l.Status, l.RemainingCents
	switch {
	case hasStatus && !explicitRemaining:
		if l.Status == "settled" {
			l.RemainingCents = 0
		} else if l.RemainingCents == 0 {
			return Lending{}, errs.Invalid()
		}
	case !hasStatus && explicitRemaining:
		if l.RemainingCents == 0 {
			l.Status = "settled"
		} else {
			l.Status = "open"
		}
	default:
		if (l.RemainingCents == 0) != (l.Status == "settled") {
			return Lending{}, errs.Invalid()
		}
	}
	if l.Status != origStatus || l.RemainingCents != origRemaining {
		if _, e := c.Q.Exec("update lendings set remaining_cents=?,status=? where id=?", l.RemainingCents, l.Status, l.ID); e != nil {
			return Lending{}, e
		}
	}
	return l, nil
}

func repay(c *httpx.C, b Payment) (any, error) {
	l, e := lendingForUpdate(c.Q, c.ID)
	if e != nil {
		return nil, e
	}
	if l.Status != "open" {
		return nil, errs.Invalid()
	}
	n := b.AmountCents
	if n <= 0 || n > l.RemainingCents {
		return nil, errs.Invalid()
	}
	if e = accounts.Lock(c.Q, b.AccountID); e != nil {
		return nil, e
	}
	l.RemainingCents -= n
	if l.RemainingCents == 0 {
		l.Status = "settled"
	}
	if l.Direction == "borrowed" {
		n = -n
	}
	if e = accounts.Post(c, b.AccountID, n, accounts.Log{Type: "repayment", OccurredOn: b.OccurredOn, Remark: b.Remark}); e != nil {
		return nil, e
	}
	_, e = c.Q.Exec("insert into records(lending_id,amount_cents,account_id,occurred_on,remark) values(?,?,?,?,?)", l.ID, b.AmountCents, b.AccountID, b.OccurredOn, b.Remark)
	if e != nil {
		return nil, e
	}
	if _, e = c.Q.Exec("update lendings set remaining_cents=?,status=? where id=?", l.RemainingCents, l.Status, l.ID); e != nil {
		return nil, e
	}
	out, e := lending(c.Q, l.ID)
	if e != nil {
		return nil, e
	}
	uid, e := db.EnsureSyncUID(c.Q, "lendings", out.ID)
	if e != nil {
		return nil, e
	}
	out.SyncUID = uid
	if e = appendLiabilitySync(c, "lendings", out.ID, uid, "upsert", out); e != nil {
		return nil, e
	}
	return out, nil
}
