package ledger

import (
	"database/sql"
	"encoding/json"
	"errors"
	"maps"

	"sky-ledger/internal/modules/ledger/rules"
	"sky-ledger/internal/modules/ledger/sharing"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

type CategoryRule = rules.Rule
type CategoryRuleSyncInput = rules.SyncInput
type SharePlanSyncRow = sharing.SyncRow
type SharePlanSyncInput = sharing.SyncInput

func UpsertCategoryRuleSync(c *httpx.C, id int64, clientKey string, in CategoryRuleSyncInput) (CategoryRule, error) {
	return rules.UpsertSync(c, id, clientKey, in)
}

func DeleteCategoryRuleSync(c *httpx.C, id int64, clientKey string) (bool, string, int64, error) {
	return rules.DeleteSync(c, id, clientKey)
}

func UpsertSharePlanSync(c *httpx.C, id int64, clientKey string, in SharePlanSyncInput) (SharePlanSyncRow, error) {
	return sharing.UpsertSync(c, id, clientKey, in)
}

func DeleteSharePlanSync(c *httpx.C, id int64, clientKey string) (bool, string, int64, error) {
	return sharing.DeleteSync(c, id, clientKey)
}

func libraryEntityType(table string) string {
	if table == "recurring" {
		return "recurring_rules"
	}
	return "templates"
}

func appendLibrarySync(c *httpx.C, table string, id int64, uid, op string, body httpx.Patch) error {
	rawPayload := "{}"
	if op == "upsert" && body != nil {
		payload := maps.Clone(body)
		_ = payload.Set("id", id)
		_ = payload.Set("sync_uid", uid)
		raw, err := json.Marshal(payload)
		if err != nil {
			return err
		}
		rawPayload = string(raw)
	}
	_, err := db.AppendSyncChange(c.Q, db.SyncChange{
		EntityType:    libraryEntityType(table),
		EntityID:      id,
		ClientKey:     uid,
		Op:            op,
		PayloadJSON:   rawPayload,
		UpdatedAt:     c.Stamp(),
		ActorDeviceID: syncActorDeviceID(c),
	})
	return err
}

func UpsertLibrarySync(c *httpx.C, table string, id int64, clientKey string, patch httpx.Patch) (httpx.Patch, string, int64, error) {
	if table != "recurring" && table != "templates" {
		return nil, "", 0, errs.Invalid()
	}
	if id == 0 && clientKey != "" {
		err := c.Q.QueryRow("select id from "+table+" where sync_uid=?", clientKey).Scan(&id)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return nil, "", 0, err
		}
	}
	b := maps.Clone(patch)
	if b == nil {
		return nil, "", 0, errs.Invalid()
	}
	delete(b, "id")
	delete(b, "sync_uid")
	wasPaused := false
	if id > 0 {
		old, err := libraryForUpdate(c.Q, table, id)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return nil, "", 0, err
		}
		if err == nil {
			var merged httpx.Patch
			if json.Unmarshal([]byte(old.Body), &merged) != nil || merged == nil {
				return nil, "", 0, errs.Invalid()
			}
			if table == "recurring" {
				wasPaused = !patchBoolDefault(merged, "auto_enabled", true)
			}
			maps.Copy(merged, b)
			b = merged
		} else {
			id = 0
		}
	}
	if _, err := inputFrom(b); err != nil {
		return nil, "", 0, err
	}
	if table == "recurring" {
		if err := prepareRecurring(b, c.Today(), wasPaused); err != nil {
			return nil, "", 0, err
		}
	}
	raw, err := json.Marshal(b)
	if err != nil {
		return nil, "", 0, err
	}
	p := httpx.Patch{}
	if err := p.Set("body", string(raw)); err != nil {
		return nil, "", 0, err
	}
	fields := "body"
	if id == 0 && clientKey != "" {
		if err := p.Set("sync_uid", clientKey); err != nil {
			return nil, "", 0, err
		}
		fields += " sync_uid"
	}
	id, err = p.Save(c.Q, table, id, fields)
	if err != nil {
		return nil, "", 0, err
	}
	uid, err := db.EnsureSyncUID(c.Q, table, id)
	if err != nil {
		return nil, "", 0, err
	}
	if err := b.Set("id", id); err != nil {
		return nil, "", 0, err
	}
	if err := b.Set("sync_uid", uid); err != nil {
		return nil, "", 0, err
	}
	if err := appendLibrarySync(c, table, id, uid, "upsert", b); err != nil {
		return nil, "", 0, err
	}
	return b, uid, id, nil
}

func DeleteLibrarySync(c *httpx.C, table string, id int64, clientKey string) (bool, string, int64, error) {
	if table != "recurring" && table != "templates" {
		return false, "", 0, errs.Invalid()
	}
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
	if err := appendLibrarySync(c, table, id, uid, "delete", nil); err != nil {
		return false, "", 0, err
	}
	return true, uid, id, nil
}
