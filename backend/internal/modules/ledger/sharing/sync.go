package sharing

import (
	"database/sql"
	"encoding/json"
	"errors"
	"strings"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

type SyncRow struct {
	ID               int64  `json:"id"`
	SyncUID          string `json:"sync_uid,omitempty"`
	TransactionID    int64  `json:"transaction_id"`
	Mode             string `json:"mode"`
	BasisCents       int64  `json:"basis_cents"`
	ExpectedCents    int64  `json:"expected_cents"`
	ParticipantsJSON string `json:"participants_json"`
}

type SyncInput struct {
	TransactionID    int64  `json:"transaction_id"`
	Mode             string `json:"mode"`
	BasisCents       int64  `json:"basis_cents"`
	ExpectedCents    int64  `json:"expected_cents"`
	ParticipantsJSON string `json:"participants_json"`
}

func actorDeviceID(c *httpx.C) string {
	if c.Context == nil {
		return ""
	}
	return c.GetString("sync.actor_device_id")
}

func appendSharePlanSync(c *httpx.C, id int64, uid, op string, row *SyncRow) error {
	rawPayload := "{}"
	if op == "upsert" && row != nil {
		raw, err := json.Marshal(row)
		if err != nil {
			return err
		}
		rawPayload = string(raw)
	}
	_, err := db.AppendSyncChange(c.Q, db.SyncChange{
		EntityType:    "share_plans",
		EntityID:      id,
		ClientKey:     uid,
		Op:            op,
		PayloadJSON:   rawPayload,
		UpdatedAt:     c.Stamp(),
		ActorDeviceID: actorDeviceID(c),
	})
	return err
}

func UpsertSync(c *httpx.C, id int64, clientKey string, in SyncInput) (SyncRow, error) {
	if in.TransactionID <= 0 || in.BasisCents <= 0 {
		return SyncRow{}, errs.Invalid()
	}
	var parts []sharePart
	if json.Unmarshal([]byte(in.ParticipantsJSON), &parts) != nil {
		return SyncRow{}, errs.Invalid()
	}
	for i := range parts {
		parts[i].Name = strings.TrimSpace(parts[i].Name)
	}
	total, err := allocateShares(in.Mode, in.BasisCents, parts, true)
	if err != nil {
		return SyncRow{}, err
	}
	canonical, err := json.Marshal(parts)
	if err != nil {
		return SyncRow{}, err
	}
	if in.ExpectedCents > 0 && total != in.ExpectedCents {
		return SyncRow{}, errs.Invalid()
	}
	var txExists int64
	if err := c.Q.QueryRow("select id from transactions where id=?", in.TransactionID).Scan(&txExists); err != nil {
		return SyncRow{}, err
	}
	if _, err := c.Q.Exec(
		`insert into share_plans(transaction_id,mode,basis_cents,expected_cents,participants_json,sync_uid)
		 values(?,?,?,?,?,?)
		 on conflict(transaction_id) do update set mode=excluded.mode,basis_cents=excluded.basis_cents,
		 expected_cents=excluded.expected_cents,participants_json=excluded.participants_json,
		 sync_uid=case when excluded.sync_uid<>'' then excluded.sync_uid else share_plans.sync_uid end`,
		in.TransactionID, in.Mode, in.BasisCents, total, string(canonical), clientKey,
	); err != nil {
		return SyncRow{}, err
	}
	row, err := db.One[SyncRow](c.Q, "select id,sync_uid,transaction_id,mode,basis_cents,expected_cents,participants_json from share_plans where transaction_id=?", in.TransactionID)
	if err != nil {
		return SyncRow{}, err
	}
	uid, err := db.EnsureSyncUID(c.Q, "share_plans", row.ID)
	if err != nil {
		return SyncRow{}, err
	}
	row.SyncUID = uid
	if err := appendSharePlanSync(c, row.ID, uid, "upsert", &row); err != nil {
		return SyncRow{}, err
	}
	return row, nil
}

func DeleteSync(c *httpx.C, id int64, clientKey string) (bool, string, int64, error) {
	if id == 0 && clientKey != "" {
		err := c.Q.QueryRow("select id from share_plans where sync_uid=?", clientKey).Scan(&id)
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
	err := c.Q.QueryRow("select sync_uid from share_plans where id=?", id).Scan(&uid)
	if errors.Is(err, sql.ErrNoRows) {
		return false, "", 0, nil
	}
	if err != nil {
		return false, "", 0, err
	}
	if _, err := c.Q.Exec("delete from share_plans where id=?", id); err != nil {
		return false, "", 0, err
	}
	if err := appendSharePlanSync(c, id, uid, "delete", nil); err != nil {
		return false, "", 0, err
	}
	return true, uid, id, nil
}
