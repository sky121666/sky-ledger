package liabilities

import (
	"database/sql"
	"encoding/json"
	"errors"
	"maps"
	"math"
	"time"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

type CardSettingsSync struct {
	AccountID          int64  `json:"account_id"`
	SyncUID            string `json:"sync_uid,omitempty"`
	StatementDay       int    `json:"statement_day"`
	DueDay             int    `json:"due_day"`
	MinimumBPS         int64  `json:"minimum_bps"`
	MinimumFloorCents  int64  `json:"minimum_floor_cents"`
	OpeningCents       int64  `json:"opening_cents"`
	ManualMinimumCents int64  `json:"manual_minimum_cents"`
	ManualStatementOn  string `json:"manual_statement_on"`
	Version            int64  `json:"version"`
}

func actorDeviceID(c *httpx.C) string {
	if c.Context == nil {
		return ""
	}
	return c.GetString("sync.actor_device_id")
}

func appendLiabilitySync(c *httpx.C, entityType string, id int64, uid, op string, payload any) error {
	rawPayload := "{}"
	if op == "upsert" && payload != nil {
		raw, err := json.Marshal(payload)
		if err != nil {
			return err
		}
		rawPayload = string(raw)
	}
	_, err := db.AppendSyncChange(c.Q, db.SyncChange{
		EntityType:    entityType,
		EntityID:      id,
		ClientKey:     uid,
		Op:            op,
		PayloadJSON:   rawPayload,
		UpdatedAt:     c.Stamp(),
		ActorDeviceID: actorDeviceID(c),
	})
	return err
}

func UpsertPlanSync(c *httpx.C, id int64, clientKey string, patch httpx.Patch) (Plan, error) {
	if id == 0 && clientKey != "" {
		err := c.Q.QueryRow("select id from plans where sync_uid=?", clientKey).Scan(&id)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return Plan{}, err
		}
	}
	if id > 0 {
		var exists int64
		err := c.Q.QueryRow("select id from plans where id=?", id).Scan(&exists)
		if errors.Is(err, sql.ErrNoRows) {
			id = 0
		} else if err != nil {
			return Plan{}, err
		}
	}
	b := maps.Clone(patch)
	if b == nil {
		return Plan{}, errs.Invalid()
	}
	if b["next_due_date"] != nil {
		var s string
		if b.Decode("next_due_date", &s) != nil {
			return Plan{}, errs.Invalid()
		}
		if s != "" {
			if _, err := httpx.Date(s, time.DateOnly); err != nil {
				return Plan{}, err
			}
		}
	}
	if id == 0 && b["remaining_cents"] == nil {
		b["remaining_cents"] = b["total_cents"]
	}
	fields := "name account_id total_cents remaining_cents installment_cents total_periods paid_periods due_day next_due_date status note"
	if id == 0 && clientKey != "" {
		if err := b.Set("sync_uid", clientKey); err != nil {
			return Plan{}, err
		}
		fields += " sync_uid"
	}
	id, err := b.Save(c.Q, "plans", id, fields)
	if err != nil {
		return Plan{}, err
	}
	p, err := plan(c.Q, id)
	if err != nil {
		return Plan{}, err
	}
	if p.TotalCents <= 0 || p.InstallmentCents <= 0 || p.DueDay < 1 || p.DueDay > 31 || !httpx.In(p.Status, "active paid") {
		return Plan{}, errs.Invalid()
	}
	p.Schedule = p.Recount()
	if p.RemainingCents == 0 {
		p.Status = "paid"
	}
	p, err = persistProgress(c, p)
	if err != nil {
		return Plan{}, err
	}
	uid, err := db.EnsureSyncUID(c.Q, "plans", p.ID)
	if err != nil {
		return Plan{}, err
	}
	p.SyncUID = uid
	if err := appendLiabilitySync(c, "liabilities", p.ID, uid, "upsert", p); err != nil {
		return Plan{}, err
	}
	return p, nil
}

func DeletePlanSync(c *httpx.C, id int64, clientKey string) (bool, string, int64, error) {
	return deleteTableSync(c, "plans", "liabilities", id, clientKey)
}

func UpsertLendingSync(c *httpx.C, id int64, clientKey string, patch httpx.Patch) (Lending, error) {
	if id == 0 && clientKey != "" {
		err := c.Q.QueryRow("select id from lendings where sync_uid=?", clientKey).Scan(&id)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return Lending{}, err
		}
	}
	if id > 0 {
		var exists int64
		err := c.Q.QueryRow("select id from lendings where id=?", id).Scan(&exists)
		if errors.Is(err, sql.ErrNoRows) {
			id = 0
		} else if err != nil {
			return Lending{}, err
		}
	}
	b := maps.Clone(patch)
	if b == nil {
		return Lending{}, errs.Invalid()
	}
	if b["due_date"] != nil {
		var s string
		if b.Decode("due_date", &s) != nil {
			return Lending{}, errs.Invalid()
		}
		if s != "" {
			if _, err := httpx.Date(s, time.DateOnly); err != nil {
				return Lending{}, err
			}
		}
	}
	if id == 0 && b["remaining_cents"] == nil {
		b["remaining_cents"] = b["principal_cents"]
	}
	fields := "direction counterparty principal_cents remaining_cents due_date status note"
	if id == 0 && clientKey != "" {
		if err := b.Set("sync_uid", clientKey); err != nil {
			return Lending{}, err
		}
		fields += " sync_uid"
	}
	id, err := b.Save(c.Q, "lendings", id, fields)
	if err != nil {
		return Lending{}, err
	}
	l, err := lending(c.Q, id)
	if err != nil {
		return Lending{}, err
	}
	if l.PrincipalCents <= 0 || !httpx.In(l.Status, "open settled") {
		return Lending{}, errs.Invalid()
	}
	uid, err := db.EnsureSyncUID(c.Q, "lendings", l.ID)
	if err != nil {
		return Lending{}, err
	}
	l.SyncUID = uid
	if err := appendLiabilitySync(c, "lendings", l.ID, uid, "upsert", l); err != nil {
		return Lending{}, err
	}
	return l, nil
}

func DeleteLendingSync(c *httpx.C, id int64, clientKey string) (bool, string, int64, error) {
	return deleteTableSync(c, "lendings", "lendings", id, clientKey)
}

func UpsertCardSettingsSync(c *httpx.C, accountID int64, clientKey string, in CardSettingsSync) (CardSettingsSync, error) {
	if accountID == 0 {
		accountID = in.AccountID
	}
	if accountID == 0 && clientKey != "" {
		err := c.Q.QueryRow("select id from card_settings where sync_uid=?", clientKey).Scan(&accountID)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return CardSettingsSync{}, err
		}
	}
	if accountID <= 0 || in.StatementDay < 1 || in.StatementDay > 31 || in.DueDay < 1 || in.DueDay > 31 ||
		in.MinimumBPS < 0 || in.MinimumBPS > 10000 || in.MinimumFloorCents < 0 ||
		(in.MinimumBPS == 0 && in.MinimumFloorCents == 0) || in.OpeningCents < 0 || in.ManualMinimumCents < 0 ||
		(in.ManualStatementOn != "" && len(in.ManualStatementOn) != 10) ||
		(in.ManualStatementOn == "" && in.ManualMinimumCents != 0) {
		return CardSettingsSync{}, errs.Invalid()
	}
	if in.ManualStatementOn != "" {
		if _, err := httpx.Date(in.ManualStatementOn, time.DateOnly); err != nil {
			return CardSettingsSync{}, err
		}
	}
	ver := max(int64(1), in.Version)
	if ver == math.MaxInt64 {
		return CardSettingsSync{}, errs.Invalid()
	}
	if _, err := c.Q.Exec(
		`insert into card_settings(id,statement_day,due_day,minimum_bps,minimum_floor_cents,opening_cents,manual_minimum_cents,manual_statement_on,version,sync_uid)
		 values(?,?,?,?,?,?,?,?,?,?)
		 on conflict(id) do update set statement_day=excluded.statement_day,due_day=excluded.due_day,
		 minimum_bps=excluded.minimum_bps,minimum_floor_cents=excluded.minimum_floor_cents,
		 opening_cents=excluded.opening_cents,manual_minimum_cents=excluded.manual_minimum_cents,
		 manual_statement_on=excluded.manual_statement_on,
		 version=case when excluded.version>card_settings.version then excluded.version else card_settings.version+1 end,
		 sync_uid=case when excluded.sync_uid<>'' then excluded.sync_uid else card_settings.sync_uid end`,
		accountID, in.StatementDay, in.DueDay, in.MinimumBPS, in.MinimumFloorCents,
		in.OpeningCents, in.ManualMinimumCents, in.ManualStatementOn, ver, clientKey,
	); err != nil {
		return CardSettingsSync{}, err
	}
	uid, err := db.EnsureSyncUID(c.Q, "card_settings", accountID)
	if err != nil {
		return CardSettingsSync{}, err
	}
	row, err := loadCardSettingsSync(c.Q, accountID)
	if err != nil {
		return CardSettingsSync{}, err
	}
	row.SyncUID = uid
	if err := appendLiabilitySync(c, "card_settings", accountID, uid, "upsert", row); err != nil {
		return CardSettingsSync{}, err
	}
	return row, nil
}

func DeleteCardSettingsSync(c *httpx.C, accountID int64, clientKey string) (bool, string, int64, error) {
	return deleteTableSync(c, "card_settings", "card_settings", accountID, clientKey)
}

func loadCardSettingsSync(q db.Query, accountID int64) (CardSettingsSync, error) {
	return db.One[CardSettingsSync](
		q,
		`select id as account_id,sync_uid,statement_day,due_day,minimum_bps,minimum_floor_cents,opening_cents,manual_minimum_cents,manual_statement_on,version
		 from card_settings where id=?`,
		accountID,
	)
}

func deleteTableSync(c *httpx.C, table, entityType string, id int64, clientKey string) (bool, string, int64, error) {
	if id == 0 && clientKey != "" {
		err := c.Q.QueryRow("select id from "+table+" where sync_uid=?", clientKey).Scan(&id)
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
	err := c.Q.QueryRow("select sync_uid from "+table+" where id=?", id).Scan(&uid)
	if errors.Is(err, sql.ErrNoRows) {
		return false, "", 0, nil
	}
	if err != nil {
		return false, "", 0, err
	}
	if _, err := c.Q.Exec("delete from "+table+" where id=?", id); err != nil {
		return false, "", 0, err
	}
	if err := appendLiabilitySync(c, entityType, id, uid, "delete", nil); err != nil {
		return false, "", 0, err
	}
	return true, uid, id, nil
}
