package inventory

import (
	"database/sql"
	"encoding/json"
	"errors"
	"maps"
	"time"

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

func appendInventorySync(c *httpx.C, id int64, uid, op string, it *Item) error {
	rawPayload := "{}"
	if op == "upsert" && it != nil {
		payload := struct {
			ID           int64  `json:"id"`
			SyncUID      string `json:"sync_uid"`
			Name         string `json:"name"`
			Category     string `json:"category"`
			IsMedicine   bool   `json:"is_medicine"`
			Barcode      string `json:"barcode"`
			Unit         string `json:"unit"`
			NeedsRestock bool   `json:"needs_restock"`
			SnoozedUntil string `json:"snoozed_until"`
			Note         string `json:"note"`
		}{
			ID:           it.ID,
			SyncUID:      uid,
			Name:         it.Name,
			Category:     it.Category,
			IsMedicine:   it.IsMedicine,
			Barcode:      it.Barcode,
			Unit:         it.Unit,
			NeedsRestock: it.NeedsRestock,
			SnoozedUntil: it.SnoozedUntil,
			Note:         it.Note,
		}
		raw, err := json.Marshal(payload)
		if err != nil {
			return err
		}
		rawPayload = string(raw)
	}
	_, err := db.AppendSyncChange(c.Q, db.SyncChange{
		EntityType:    "inventory_items",
		EntityID:      id,
		ClientKey:     uid,
		Op:            op,
		PayloadJSON:   rawPayload,
		UpdatedAt:     c.Stamp(),
		ActorDeviceID: actorDeviceID(c),
	})
	return err
}

func UpsertSync(c *httpx.C, id int64, clientKey string, patch httpx.Patch) (Item, error) {
	if id == 0 && clientKey != "" {
		err := c.Q.QueryRow("select id from inventory_items where sync_uid=?", clientKey).Scan(&id)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return Item{}, err
		}
	}
	if id > 0 {
		var exists int64
		err := c.Q.QueryRow("select id from inventory_items where id=?", id).Scan(&exists)
		if errors.Is(err, sql.ErrNoRows) {
			id = 0
		} else if err != nil {
			return Item{}, err
		}
	}
	b := maps.Clone(patch)
	if b == nil {
		return Item{}, errs.Invalid()
	}
	if id == 0 || b["name"] != nil {
		var name string
		if b.Decode("name", &name) != nil || name == "" {
			return Item{}, errs.Invalid()
		}
	}
	if b["snoozed_until"] != nil {
		var s string
		if b.Decode("snoozed_until", &s) != nil {
			return Item{}, errs.Invalid()
		}
		if s != "" {
			if _, err := httpx.Date(s, time.RFC3339); err != nil {
				return Item{}, err
			}
		}
	}
	fields := "name category is_medicine barcode unit needs_restock snoozed_until note"
	if id == 0 && clientKey != "" {
		if err := b.Set("sync_uid", clientKey); err != nil {
			return Item{}, err
		}
		fields += " sync_uid"
	}
	id, err := b.Save(c.Q, "inventory_items", id, fields)
	if err != nil {
		return Item{}, err
	}
	uid, err := db.EnsureSyncUID(c.Q, "inventory_items", id)
	if err != nil {
		return Item{}, err
	}
	it, err := item(c, id)
	if err != nil {
		return Item{}, err
	}
	it.SyncUID = uid
	if err := appendInventorySync(c, id, uid, "upsert", &it); err != nil {
		return Item{}, err
	}
	return it, nil
}

func DeleteSync(c *httpx.C, id int64, clientKey string) (bool, string, int64, error) {
	if id == 0 && clientKey != "" {
		err := c.Q.QueryRow("select id from inventory_items where sync_uid=?", clientKey).Scan(&id)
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
	err := c.Q.QueryRow("select sync_uid from inventory_items where id=?", id).Scan(&uid)
	if errors.Is(err, sql.ErrNoRows) {
		return false, "", 0, nil
	}
	if err != nil {
		return false, "", 0, err
	}
	if _, err := c.Q.Exec("delete from inventory_items where id=?", id); err != nil {
		return false, "", 0, err
	}
	if err := appendInventorySync(c, id, uid, "delete", nil); err != nil {
		return false, "", 0, err
	}
	return true, uid, id, nil
}
