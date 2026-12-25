package rules

import (
	"database/sql"
	"encoding/json"
	"errors"
	"strings"

	"sky-ledger/internal/modules/ledger/model"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

type SyncInput struct {
	Field      string `json:"field"`
	Mode       string `json:"mode"`
	Pattern    string `json:"pattern"`
	Type       string `json:"type"`
	CategoryID int64  `json:"category_id"`
	Priority   int    `json:"priority"`
	Enabled    *bool  `json:"enabled"`
	UpdatedAt  string `json:"updated_at,omitempty"`
}

func actorDeviceID(c *httpx.C) string {
	if c.Context == nil {
		return ""
	}
	return c.GetString("sync.actor_device_id")
}

func appendRuleSync(c *httpx.C, id int64, uid, op string, r *Rule) error {
	rawPayload := "{}"
	if op == "upsert" && r != nil {
		raw, err := json.Marshal(r)
		if err != nil {
			return err
		}
		rawPayload = string(raw)
	}
	_, err := db.AppendSyncChange(c.Q, db.SyncChange{
		EntityType:    "category_rules",
		EntityID:      id,
		ClientKey:     uid,
		Op:            op,
		PayloadJSON:   rawPayload,
		UpdatedAt:     c.Stamp(),
		ActorDeviceID: actorDeviceID(c),
	})
	return err
}

func UpsertSync(c *httpx.C, id int64, clientKey string, in SyncInput) (Rule, error) {
	f := ruleFields{
		Field:      in.Field,
		Mode:       in.Mode,
		Pattern:    strings.TrimSpace(in.Pattern),
		Type:       in.Type,
		CategoryID: in.CategoryID,
		Priority:   in.Priority,
	}
	if !f.valid() {
		return Rule{}, errs.Invalid()
	}
	enabled := true
	if in.Enabled != nil {
		enabled = *in.Enabled
	}
	var ok bool
	if err := c.Q.QueryRow("select exists(select 1 from categories where id=? and type=?)", f.CategoryID, f.Type).Scan(&ok); err != nil {
		return Rule{}, err
	}
	if !ok {
		return Rule{}, errs.BadRequest("请选择相同收支类型的分类")
	}
	if id == 0 && clientKey != "" {
		err := c.Q.QueryRow("select id from category_rules where sync_uid=?", clientKey).Scan(&id)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return Rule{}, err
		}
	}
	stamp := model.NextUpdatedAt(in.UpdatedAt, c.Stamp())
	if id > 0 {
		var exists int64
		err := c.Q.QueryRow("select id from category_rules where id=?", id).Scan(&exists)
		if errors.Is(err, sql.ErrNoRows) {
			id = 0
		} else if err != nil {
			return Rule{}, err
		}
	}
	var err error
	if id == 0 {
		id, err = db.Insert(
			c.Q,
			`insert into category_rules(field,mode,pattern,type,category_id,priority,enabled,updated_at,sync_uid) values(?,?,?,?,?,?,?,?,?)`,
			f.Field, f.Mode, f.Pattern, f.Type, f.CategoryID, f.Priority, enabled, stamp, clientKey,
		)
	} else {
		_, err = c.Q.Exec(
			`update category_rules set field=?,mode=?,pattern=?,type=?,category_id=?,priority=?,enabled=?,updated_at=?,sync_uid=case when ?<>'' then ? else sync_uid end where id=?`,
			f.Field, f.Mode, f.Pattern, f.Type, f.CategoryID, f.Priority, enabled, stamp, clientKey, clientKey, id,
		)
	}
	if err != nil {
		return Rule{}, err
	}
	uid, err := db.EnsureSyncUID(c.Q, "category_rules", id)
	if err != nil {
		return Rule{}, err
	}
	r, err := db.One[Rule](c.Q, selectCategoryRules+"where r.id=?", id)
	if err != nil {
		return Rule{}, err
	}
	r.SyncUID = uid
	if err := appendRuleSync(c, id, uid, "upsert", &r); err != nil {
		return Rule{}, err
	}
	return r, nil
}

func DeleteSync(c *httpx.C, id int64, clientKey string) (bool, string, int64, error) {
	if id == 0 && clientKey != "" {
		err := c.Q.QueryRow("select id from category_rules where sync_uid=?", clientKey).Scan(&id)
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
	err := c.Q.QueryRow("select sync_uid from category_rules where id=?", id).Scan(&uid)
	if errors.Is(err, sql.ErrNoRows) {
		return false, "", 0, nil
	}
	if err != nil {
		return false, "", 0, err
	}
	if _, err := c.Q.Exec("delete from category_rules where id=?", id); err != nil {
		return false, "", 0, err
	}
	if err := appendRuleSync(c, id, uid, "delete", nil); err != nil {
		return false, "", 0, err
	}
	return true, uid, id, nil
}
