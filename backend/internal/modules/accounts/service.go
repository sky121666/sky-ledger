package accounts

import (
	"math"
	"strings"
	"time"

	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
	"sky-ledger/internal/platform/money"
)

func Post(c *httpx.C, id, delta int64, l Log) error {
	a, e := getForUpdate(c.Q, id)
	if e != nil {
		return e
	}
	if Debt(a.Type) && l.Type != "adjustment" {
		if delta == math.MinInt64 {
			return errs.Invalid()
		}
		delta = -delta
	}
	balance, e := money.Add(a.BalanceCents, delta)
	if e != nil {
		return e
	}
	if Debt(a.Type) && l.TransactionID == nil && balance < 0 {
		return errs.Invalid()
	}
	if _, e = httpx.Date(l.OccurredOn, time.DateOnly); e != nil {
		return e
	}
	if _, e = c.Q.Exec("update accounts set balance_cents=? where id=?", balance, id); e != nil {
		return e
	}
	_, e = c.Q.Exec("insert into account_logs(account_id,transaction_id,type,delta_cents,occurred_on,remark,category_name,category_icon,created_at) values(?,?,?,?,?,?,?,?,?)", id, l.TransactionID, l.Type, delta, l.OccurredOn, l.Remark, l.CategoryName, l.CategoryIcon, c.Stamp())
	return e
}

func save(c *httpx.C) (any, error) {
	b, e := httpx.Bind[httpx.Patch](c)
	if e != nil {
		return nil, e
	}
	fields := "name type icon credit_limit_cents note"
	if c.ID == 0 {
		fields += " initial_balance_cents balance_cents"
		delete(b, "balance_cents")
		if v := b["initial_balance_cents"]; v != nil {
			b["balance_cents"] = v
		}
	} else {
		fields += " is_archived sort_order"
	}
	if c.ID == 0 || b["type"] != nil {
		var typ string
		if b.Decode("type", &typ) != nil || !httpx.In(typ, "bank cash credit loan wallet investment other") {
			return nil, errs.Invalid()
		}
		if c.ID > 0 {
			old, e := Get(c.Q, c.ID)
			if e != nil {
				return nil, e
			}
			if Debt(old.Type) != Debt(typ) {
				if e = protect(c); e != nil {
					return nil, e
				}
			}
		}
	}
	if c.ID == 0 || b["name"] != nil {
		var name string
		if b.Decode("name", &name) != nil || strings.TrimSpace(name) == "" {
			return nil, errs.Invalid()
		}
	}
	var id int64
	if key := strings.TrimSpace(c.GetHeader("Idempotency-Key")); c.ID == 0 && key != "" {
		id, e = createOnce(c.Q, b, fields, key)
	} else {
		id, e = b.Save(c.Q, "accounts", c.ID, fields)
	}
	if e != nil {
		return nil, e
	}
	r, e := Get(c.Q, id)
	if Debt(r.Type) && r.BalanceCents < 0 {
		return nil, errs.Invalid()
	}
	return r, e
}

func protect(c *httpx.C) error {
	ok, e := hasLogs(c.Q, c.ID)
	if e != nil {
		return e
	}
	if ok {
		return errs.Conflict("已有流水，请归档账户")
	}
	_, e = c.Q.Exec("delete from duplicate_ignore_rules where account_id=?", c.ID)
	return e
}

func adjust(c *httpx.C) (any, error) {
	b, e := httpx.Bind[Adjustment](c)
	if e != nil {
		return nil, e
	}
	if b.TargetBalanceCents == nil {
		return nil, errs.Invalid()
	}
	a, e := getForUpdate(c.Q, c.ID)
	if e != nil {
		return nil, e
	}
	target := *b.TargetBalanceCents
	d := target - a.BalanceCents
	if (target >= a.BalanceCents) != (d >= 0) {
		return nil, errs.Invalid()
	}
	if e = Post(c, c.ID, d, Log{Type: "adjustment", OccurredOn: b.OccurredOn, Remark: b.Remark}); e != nil {
		return nil, e
	}
	return Get(c.Q, c.ID)
}
