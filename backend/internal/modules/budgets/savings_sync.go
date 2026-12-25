package budgets

import (
	"database/sql"
	"encoding/json"
	"errors"
	"strings"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

type SavingsEntrySync struct {
	ClientKey   string `json:"client_key"`
	AmountCents int64  `json:"amount_cents"`
	OccurredOn  string `json:"occurred_on"`
	Note        string `json:"note"`
	Revoked     bool   `json:"revoked"`
}

type SavingsGoalSync struct {
	ID          int64              `json:"id"`
	SyncUID     string             `json:"sync_uid,omitempty"`
	ClientKey   string             `json:"client_key"`
	Name        string             `json:"name"`
	TargetCents int64              `json:"target_cents"`
	DueOn       string             `json:"due_on"`
	Version     int64              `json:"version"`
	Entries     []SavingsEntrySync `json:"entries"`
}

func loadSavingsGoalSync(q db.Query, id int64) (SavingsGoalSync, error) {
	g, err := db.One[SavingsGoalSync](q, "select id,sync_uid,client_key,name,target_cents,due_on,version from savings_goals where id=?", id)
	if err != nil {
		return SavingsGoalSync{}, err
	}
	entries, err := db.Select[SavingsEntrySync](q, "select client_key,amount_cents,occurred_on,note,revoked from savings_entries where goal_id=? order by id asc", id)
	if err != nil {
		return SavingsGoalSync{}, err
	}
	if entries == nil {
		entries = []SavingsEntrySync{}
	}
	g.Entries = entries
	return g, nil
}

func appendSavingsGoalSync(c *httpx.C, id int64, uid, op string) error {
	rawPayload := "{}"
	if op == "upsert" {
		row, err := loadSavingsGoalSync(c.Q, id)
		if err != nil {
			return err
		}
		row.SyncUID = uid
		raw, err := json.Marshal(row)
		if err != nil {
			return err
		}
		rawPayload = string(raw)
	}
	_, err := db.AppendSyncChange(c.Q, db.SyncChange{
		EntityType:    "savings_goals",
		EntityID:      id,
		ClientKey:     uid,
		Op:            op,
		PayloadJSON:   rawPayload,
		UpdatedAt:     c.Stamp(),
		ActorDeviceID: actorDeviceID(c),
	})
	return err
}

func UpsertSavingsGoalSync(c *httpx.C, id int64, clientKey string, in SavingsGoalSync) (SavingsGoalSync, error) {
	in.Name = strings.TrimSpace(in.Name)
	b := goalInput{Name: in.Name, Target: in.TargetCents, Due: in.DueOn}
	if !b.valid() {
		return SavingsGoalSync{}, errs.Invalid()
	}
	goalKey := strings.TrimSpace(in.ClientKey)
	if goalKey == "" {
		goalKey = clientKey
	}
	if !planKey.MatchString(goalKey) {
		return SavingsGoalSync{}, errs.Invalid()
	}
	if id == 0 && clientKey != "" {
		err := c.Q.QueryRow("select id from savings_goals where sync_uid=?", clientKey).Scan(&id)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return SavingsGoalSync{}, err
		}
	}
	if id == 0 {
		err := c.Q.QueryRow("select id from savings_goals where client_key=?", goalKey).Scan(&id)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return SavingsGoalSync{}, err
		}
	}
	if id > 0 {
		var exists int64
		err := c.Q.QueryRow("select id from savings_goals where id=?", id).Scan(&exists)
		if errors.Is(err, sql.ErrNoRows) {
			id = 0
		} else if err != nil {
			return SavingsGoalSync{}, err
		}
	}
	ver := max(int64(1), in.Version)
	var err error
	if id == 0 {
		id, err = db.Insert(
			c.Q,
			`insert into savings_goals(client_key,name,target_cents,due_on,version,sync_uid) values(?,?,?,?,?,?)`,
			goalKey, in.Name, in.TargetCents, in.DueOn, ver, clientKey,
		)
	} else {
		_, err = c.Q.Exec(
			`update savings_goals set name=?,target_cents=?,due_on=?,version=case when ?>version then ? else version+1 end,
			 sync_uid=case when ?<>'' then ? else sync_uid end where id=?`,
			in.Name, in.TargetCents, in.DueOn, ver, ver, clientKey, clientKey, id,
		)
	}
	if err != nil {
		return SavingsGoalSync{}, err
	}
	for _, e := range in.Entries {
		e.Note = strings.TrimSpace(e.Note)
		if !planKey.MatchString(e.ClientKey) || e.AmountCents < 1 || e.AmountCents > maxPlanCents || !validDay(e.OccurredOn) || !validText(e.Note, 120) {
			return SavingsGoalSync{}, errs.Invalid()
		}
		revoked := int64(0)
		if e.Revoked {
			revoked = 1
		}
		if _, err := c.Q.Exec(
			`insert into savings_entries(goal_id,client_key,amount_cents,occurred_on,note,revoked) values(?,?,?,?,?,?)
			 on conflict(client_key) do update set amount_cents=excluded.amount_cents,occurred_on=excluded.occurred_on,note=excluded.note,revoked=excluded.revoked`,
			id, e.ClientKey, e.AmountCents, e.OccurredOn, e.Note, revoked,
		); err != nil {
			return SavingsGoalSync{}, err
		}
	}
	if _, err := loadGoals(c.Q, id); err != nil {
		return SavingsGoalSync{}, err
	}
	uid, err := db.EnsureSyncUID(c.Q, "savings_goals", id)
	if err != nil {
		return SavingsGoalSync{}, err
	}
	if err := appendSavingsGoalSync(c, id, uid, "upsert"); err != nil {
		return SavingsGoalSync{}, err
	}
	return loadSavingsGoalSync(c.Q, id)
}

func DeleteSavingsGoalSync(c *httpx.C, id int64, clientKey string) (bool, string, int64, error) {
	if id == 0 && clientKey != "" {
		err := c.Q.QueryRow("select id from savings_goals where sync_uid=?", clientKey).Scan(&id)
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
	err := c.Q.QueryRow("select sync_uid from savings_goals where id=?", id).Scan(&uid)
	if errors.Is(err, sql.ErrNoRows) {
		return false, "", 0, nil
	}
	if err != nil {
		return false, "", 0, err
	}
	if _, err := c.Q.Exec("delete from savings_entries where goal_id=?", id); err != nil {
		return false, "", 0, err
	}
	if _, err := c.Q.Exec("delete from savings_goals where id=?", id); err != nil {
		return false, "", 0, err
	}
	if err := appendSavingsGoalSync(c, id, uid, "delete"); err != nil {
		return false, "", 0, err
	}
	return true, uid, id, nil
}
