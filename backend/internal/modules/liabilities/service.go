package liabilities

import (
	"time"

	"sky-ledger/internal/modules/accounts"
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
	if c.ID == 0 && b["remaining_cents"] == nil {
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
		return p, nil
	}
	l, e := lending(c.Q, id)
	if e != nil {
		return nil, e
	}
	if l.PrincipalCents <= 0 || !httpx.In(l.Status, "open settled") {
		return nil, errs.Invalid()
	}
	return l, nil
}

func pay(c *httpx.C, b Payment) (any, error) {
	p, e := planForUpdate(c.Q, c.ID)
	if e != nil {
		return nil, e
	}
	n := b.AmountCents
	if n <= 0 || n > p.RemainingCents {
		return nil, errs.Invalid()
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
	p.RemainingCents -= n
	if p.RemainingCents == 0 {
		p.Status = "paid"
	} else if p.NextDueDate != "" {
		p.NextDueDate, e = nextDate(p.NextDueDate, p.DueDay)
		if e != nil {
			return nil, e
		}
	}
	_, e = c.Q.Exec("update plans set paid_periods=paid_periods+1,remaining_cents=?,status=?,next_due_date=? where id=?", p.RemainingCents, p.Status, p.NextDueDate, p.ID)
	if e != nil {
		return nil, e
	}
	return plan(c.Q, p.ID)
}

func repay(c *httpx.C, b Payment) (any, error) {
	l, e := lendingForUpdate(c.Q, c.ID)
	if e != nil {
		return nil, e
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
	return lending(c.Q, l.ID)
}
