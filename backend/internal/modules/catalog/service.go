package catalog

import (
	"database/sql"
	"encoding/json"
	"errors"
	"strings"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

func actorDeviceID(c *httpx.C) string {
	if c.Context == nil {
		return ""
	}
	return c.GetString("sync.actor_device_id")
}

func appendCatalogSync(c *httpx.C, table string, id int64, uid, op string, payload any) error {
	rawPayload := "{}"
	if op == "upsert" && payload != nil {
		raw, err := json.Marshal(payload)
		if err != nil {
			return err
		}
		rawPayload = string(raw)
	}
	_, err := db.AppendSyncChange(c.Q, db.SyncChange{
		EntityType:    table,
		EntityID:      id,
		ClientKey:     uid,
		Op:            op,
		PayloadJSON:   rawPayload,
		UpdatedAt:     c.Stamp(),
		ActorDeviceID: actorDeviceID(c),
	})
	return err
}

func save(c *httpx.C, t string) (any, error) {
	b, e := httpx.Bind[httpx.Patch](c)
	if e != nil {
		return nil, e
	}
	item, _, _, e := UpsertSync(c, t, c.ID, "", b)
	return item, e
}

func UpsertSync(c *httpx.C, t string, id int64, clientKey string, b httpx.Patch) (any, string, int64, error) {
	if t != "categories" && t != "tags" {
		return nil, "", 0, errs.Invalid()
	}
	if id == 0 && clientKey != "" {
		err := c.Q.QueryRow("select id from "+t+" where sync_uid=?", clientKey).Scan(&id)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return nil, "", 0, err
		}
	}
	fields := "name color"
	if t == "categories" {
		fields += " icon sort_order"
		if id == 0 {
			var typ string
			if b.Decode("type", &typ) != nil || !httpx.In(typ, "income expense") {
				return nil, "", 0, errs.Invalid()
			}
			fields += " type"
		}
	}
	if b["color"] != nil {
		var color string
		if b.Decode("color", &color) != nil {
			return nil, "", 0, errs.Invalid()
		}
		norm, ok := normalizeColor(color)
		if !ok {
			return nil, "", 0, errs.Invalid()
		}
		if err := b.Set("color", norm); err != nil {
			return nil, "", 0, err
		}
	}
	if id == 0 && clientKey != "" {
		if err := b.Set("sync_uid", clientKey); err != nil {
			return nil, "", 0, err
		}
		fields += " sync_uid"
	}
	if id == 0 || b["name"] != nil {
		var name string
		if b.Decode("name", &name) != nil || strings.TrimSpace(name) == "" {
			return nil, "", 0, errs.Invalid()
		}
	}
	savedID, e := b.Save(c.Q, t, id, fields)
	if e != nil {
		return nil, "", 0, e
	}
	uid, e := db.EnsureSyncUID(c.Q, t, savedID)
	if e != nil {
		return nil, "", 0, e
	}
	if t == "tags" {
		tag, err := db.One[Tag](c.Q, "select * from tags where id=?", savedID)
		if err != nil {
			return nil, "", 0, err
		}
		if err := appendCatalogSync(c, t, savedID, uid, "upsert", tag); err != nil {
			return nil, "", 0, err
		}
		return tag, uid, savedID, nil
	}
	cat, err := db.One[Category](c.Q, "select * from categories where id=?", savedID)
	if err != nil {
		return nil, "", 0, err
	}
	if err := appendCatalogSync(c, t, savedID, uid, "upsert", cat); err != nil {
		return nil, "", 0, err
	}
	return cat, uid, savedID, nil
}

func DeleteSync(c *httpx.C, t string, id int64, clientKey string) (bool, string, int64, error) {
	if t != "categories" && t != "tags" {
		return false, "", 0, errs.Invalid()
	}
	if id == 0 && clientKey != "" {
		err := c.Q.QueryRow("select id from "+t+" where sync_uid=?", clientKey).Scan(&id)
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
	err := c.Q.QueryRow("select sync_uid from "+t+" where id=?", id).Scan(&uid)
	if errors.Is(err, sql.ErrNoRows) {
		return false, "", 0, nil
	}
	if err != nil {
		return false, "", 0, err
	}
	if t == "tags" {
		used, e := linked(c.Q, id)
		if e != nil {
			return false, "", 0, e
		}
		if used {
			return false, "", 0, errs.Conflict("标签已关联交易")
		}
	}
	if _, err = c.Q.Exec("delete from "+t+" where id=?", id); err != nil {
		return false, "", 0, err
	}
	if err = appendCatalogSync(c, t, id, uid, "delete", nil); err != nil {
		return false, "", 0, err
	}
	return true, uid, id, nil
}

func normalizeColor(raw string) (string, bool) {
	s := strings.ToLower(strings.TrimSpace(raw))
	if s == "" {
		return "", true
	}
	if httpx.In(s, "rose amber orange emerald teal cyan blue indigo purple stone") {
		return s, true
	}
	if len(s) == 7 && s[0] == '#' {
		for _, ch := range s[1:] {
			if !((ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'f')) {
				return "", false
			}
		}
		return s, true
	}
	return "", false
}
