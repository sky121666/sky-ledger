package budgets

import (
	"database/sql"
	"encoding/json"
	"errors"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
	"sky-ledger/internal/platform/money"
)

func (b *Budget) calculate() error {
	b.RemainingCents = b.LimitCents - b.SpentCents
	usage, e := money.Ratio(b.SpentCents, b.LimitCents, 100)
	if e != nil {
		return e
	}
	b.UsagePercent = usage
	switch {
	case b.LimitCents == 0:
		b.Status = "unset"
	case b.SpentCents > b.LimitCents:
		b.Status = "over"
	case usage >= 85:
		b.Status = "near"
	default:
		b.Status = "normal"
	}
	return nil
}

func Monthly(c *httpx.C, v string, spent int64) (Month, error) {
	var m Month
	t, e := httpx.Date(v, "2006-01")
	if e != nil {
		return m, e
	}
	m.Budget, e = monthly(c.Q, v)
	if e != nil {
		return m, e
	}
	m.SpentCents = max(0, spent)
	if e = m.calculate(); e != nil {
		return m, e
	}
	days := t.AddDate(0, 1, -1).Day()
	left, elapsed := days, 0
	if v < c.Today()[:7] {
		left, elapsed = 0, days
	} else if v == c.Today()[:7] {
		elapsed = c.Now.Day()
		left = days - elapsed + 1
	}
	m.DaysRemaining = left
	m.MonthProgressPercent = elapsed * 100 / days
	if left > 0 {
		m.DailyAvailableCents = max(0, m.RemainingCents) / int64(left)
	}
	return m, nil
}

func actorDeviceID(c *httpx.C) string {
	if c.Context == nil {
		return ""
	}
	return c.GetString("sync.actor_device_id")
}

func appendBudgetSync(c *httpx.C, id int64, uid, op string, payload any) error {
	rawPayload := "{}"
	if op == "upsert" && payload != nil {
		raw, err := json.Marshal(payload)
		if err != nil {
			return err
		}
		rawPayload = string(raw)
	}
	_, err := db.AppendSyncChange(c.Q, db.SyncChange{
		EntityType:    "budgets",
		EntityID:      id,
		ClientKey:     uid,
		Op:            op,
		PayloadJSON:   rawPayload,
		UpdatedAt:     c.Stamp(),
		ActorDeviceID: actorDeviceID(c),
	})
	return err
}

func UpsertSync(c *httpx.C, clientKey string, b SyncInput) (SyncRow, error) {
	if _, err := httpx.Date(b.Month, "2006-01"); err != nil {
		return SyncRow{}, err
	}
	if b.LimitCents == nil || *b.LimitCents < 0 {
		return SyncRow{}, errs.Invalid()
	}
	if b.CategoryID != nil {
		var typ string
		if err := c.Q.QueryRow("select type from categories where id=?", b.CategoryID).Scan(&typ); err != nil {
			return SyncRow{}, err
		}
		if typ != "expense" {
			return SyncRow{}, errs.Invalid()
		}
	}
	r, err := upsert(c.Q, b)
	if err != nil {
		return SyncRow{}, err
	}
	if r.SyncUID == "" && clientKey != "" {
		if _, err := c.Q.Exec("update budgets set sync_uid=? where id=? and sync_uid=''", clientKey, r.ID); err != nil {
			return SyncRow{}, err
		}
	}
	uid, err := db.EnsureSyncUID(c.Q, "budgets", r.ID)
	if err != nil {
		return SyncRow{}, err
	}
	r.SyncUID = uid
	if err := appendBudgetSync(c, r.ID, uid, "upsert", r); err != nil {
		return SyncRow{}, err
	}
	return r, nil
}

func DeleteSync(c *httpx.C, id int64, clientKey string) (bool, string, int64, error) {
	if id == 0 && clientKey != "" {
		err := c.Q.QueryRow("select id from budgets where sync_uid=?", clientKey).Scan(&id)
		if errors.Is(err, sql.ErrNoRows) {
			return false, "", 0, nil
		}
		if err != nil {
			return false, "", 0, err
		}
	}
	if id <= 0 {
		return false, "", 0, errs.Invalid()
	}
	var uid string
	err := c.Q.QueryRow("select sync_uid from budgets where id=?", id).Scan(&uid)
	if errors.Is(err, sql.ErrNoRows) {
		return false, "", 0, nil
	}
	if err != nil {
		return false, "", 0, err
	}
	if _, err = c.Q.Exec("delete from budgets where id=?", id); err != nil {
		return false, "", 0, err
	}
	if err = appendBudgetSync(c, id, uid, "delete", nil); err != nil {
		return false, "", 0, err
	}
	return true, uid, id, nil
}
