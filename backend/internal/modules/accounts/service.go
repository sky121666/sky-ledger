package accounts

import (
	"database/sql"
	"encoding/json"
	"errors"
	"math"
	"strings"
	"time"

	"sky-ledger/internal/platform/db"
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
	created := true
	if key := strings.TrimSpace(c.GetHeader("Idempotency-Key")); c.ID == 0 && key != "" {
		id, created, e = createOnce(c.Q, b, fields, key)
	} else {
		id, e = b.Save(c.Q, "accounts", c.ID, fields)
	}
	if e != nil {
		return nil, e
	}
	if _, e = db.EnsureSyncUID(c.Q, "accounts", id); e != nil {
		return nil, e
	}
	r, e := Get(c.Q, id)
	if e != nil {
		return nil, e
	}
	if Debt(r.Type) && r.BalanceCents < 0 {
		return nil, errs.Invalid()
	}
	if c.ID > 0 || created {
		if e = appendAccountSync(c, "upsert", r); e != nil {
			return nil, e
		}
	}
	return r, nil
}

func actorDeviceID(c *httpx.C) string {
	if c.Context == nil {
		return ""
	}
	return c.GetString("sync.actor_device_id")
}

// Account sync payloads intentionally omit balance_cents; balances are derived from transactions and logs.
func appendAccountSync(c *httpx.C, op string, a Account) error {
	payload := "{}"
	if op == "upsert" {
		raw, err := json.Marshal(struct {
			ID                  int64  `json:"id"`
			SyncUID             string `json:"sync_uid"`
			Name                string `json:"name"`
			Type                string `json:"type"`
			Icon                string `json:"icon"`
			InitialBalanceCents int64  `json:"initial_balance_cents"`
			CreditLimitCents    int64  `json:"credit_limit_cents"`
			Note                string `json:"note"`
			IsArchived          bool   `json:"is_archived"`
			SortOrder           int64  `json:"sort_order"`
		}{
			ID: a.ID, SyncUID: a.SyncUID, Name: a.Name, Type: a.Type, Icon: a.Icon,
			InitialBalanceCents: a.InitialBalanceCents, CreditLimitCents: a.CreditLimitCents,
			Note: a.Note, IsArchived: a.IsArchived, SortOrder: a.SortOrder,
		})
		if err != nil {
			return err
		}
		payload = string(raw)
	}
	_, err := db.AppendSyncChange(c.Q, db.SyncChange{
		EntityType:    "accounts",
		EntityID:      a.ID,
		ClientKey:     a.SyncUID,
		Op:            op,
		PayloadJSON:   payload,
		UpdatedAt:     c.Stamp(),
		ActorDeviceID: actorDeviceID(c),
	})
	return err
}

func UpsertSync(c *httpx.C, id int64, clientKey string, b httpx.Patch) (Account, error) {
	if id == 0 && clientKey != "" {
		err := c.Q.QueryRow("select id from accounts where sync_uid=?", clientKey).Scan(&id)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return Account{}, err
		}
	}
	fields := "name type icon credit_limit_cents note"
	if id == 0 {
		fields += " initial_balance_cents balance_cents"
		delete(b, "balance_cents")
		if v := b["initial_balance_cents"]; v != nil {
			b["balance_cents"] = v
		}
		if clientKey != "" {
			if err := b.Set("sync_uid", clientKey); err != nil {
				return Account{}, err
			}
			fields += " sync_uid"
		}
	} else {
		delete(b, "balance_cents")
		fields += " is_archived sort_order"
	}
	if id == 0 || b["type"] != nil {
		var typ string
		if b.Decode("type", &typ) != nil || !httpx.In(typ, "bank cash credit loan wallet investment other") {
			return Account{}, errs.Invalid()
		}
		if id > 0 {
			old, err := Get(c.Q, id)
			if err != nil {
				return Account{}, err
			}
			if Debt(old.Type) != Debt(typ) {
				if err := protectByID(c.Q, id); err != nil {
					return Account{}, err
				}
			}
		}
	}
	if id == 0 || b["name"] != nil {
		var name string
		if b.Decode("name", &name) != nil || strings.TrimSpace(name) == "" {
			return Account{}, errs.Invalid()
		}
	}
	savedID, err := b.Save(c.Q, "accounts", id, fields)
	if err != nil {
		return Account{}, err
	}
	if _, err = db.EnsureSyncUID(c.Q, "accounts", savedID); err != nil {
		return Account{}, err
	}
	r, err := Get(c.Q, savedID)
	if err != nil {
		return Account{}, err
	}
	if Debt(r.Type) && r.BalanceCents < 0 {
		return Account{}, errs.Invalid()
	}
	if err = appendAccountSync(c, "upsert", r); err != nil {
		return Account{}, err
	}
	return r, nil
}

func DeleteSync(c *httpx.C, id int64, clientKey string) (bool, Account, error) {
	if id == 0 && clientKey != "" {
		err := c.Q.QueryRow("select id from accounts where sync_uid=?", clientKey).Scan(&id)
		if errors.Is(err, sql.ErrNoRows) {
			return false, Account{}, nil
		}
		if err != nil {
			return false, Account{}, err
		}
	}
	if id <= 0 {
		return false, Account{}, errs.Invalid()
	}
	old, err := Get(c.Q, id)
	if err != nil {
		var appErr *errs.AppError
		if errors.Is(err, sql.ErrNoRows) || (errors.As(err, &appErr) && appErr.Status == 404) {
			return false, Account{}, nil
		}
		return false, Account{}, err
	}
	if err = protectByID(c.Q, id); err != nil {
		return false, Account{}, err
	}
	if err = retireAccountReceipt(c.Q, id); err != nil {
		return false, Account{}, err
	}
	if _, err = c.Q.Exec("delete from accounts where id=?", id); err != nil {
		return false, Account{}, err
	}
	if err = appendAccountSync(c, "delete", old); err != nil {
		return false, Account{}, err
	}
	return true, old, nil
}

func protectByID(q db.Query, id int64) error {
	ok, e := hasLogs(q, id)
	if e != nil {
		return e
	}
	if ok {
		return errs.Conflict("已有流水，请归档账户")
	}
	_, e = q.Exec("delete from duplicate_ignore_rules where account_id=?", id)
	return e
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
