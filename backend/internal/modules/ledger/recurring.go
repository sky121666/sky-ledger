package ledger

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"sky-ledger/internal/modules/notifications"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

func patchStr(b httpx.Patch, key string) string {
	var s string
	if b.Decode(key, &s) == nil {
		return strings.TrimSpace(s)
	}
	return ""
}

func patchInt(b httpx.Patch, key string) int {
	var n int
	if b.Decode(key, &n) == nil {
		return n
	}
	return 0
}

func patchBoolDefault(b httpx.Patch, key string, fallback bool) bool {
	if _, ok := b[key]; !ok || b[key] == nil {
		return fallback
	}
	var v bool
	if b.Decode(key, &v) == nil {
		return v
	}
	return fallback
}

// Both the scheduler and user edits must serialize on the same rule.
// SQLite's BEGIN IMMEDIATE already holds the writer lock.
func libraryForUpdate(q db.Query, table string, id int64) (stored, error) {
	stmt := "select * from " + table + " where id=?"
	if table == "recurring" && db.IsPostgres(q) {
		stmt += " for update"
	}
	return db.One[stored](q, stmt, id)
}

// Legacy switches send the entire cached rule. Never let a stale switch
// rewind a cursor that the scheduler or a previous resume has advanced.
func protectRecurringCursor(old, change httpx.Patch, today string) {
	if _, toggle := change["auto_enabled"]; !toggle {
		return
	}
	if next := patchStr(change, "next_run_on"); next <= today && next < patchStr(old, "next_run_on") {
		delete(change, "next_run_on")
	}
	delete(change, "last_run_on")
}

func prepareRecurring(b httpx.Patch, today string, wasPaused bool) error {
	freq := patchStr(b, "frequency")
	if freq == "" {
		freq = "monthly"
	}
	if !httpx.In(freq, "daily weekly monthly") {
		return errs.Invalid()
	}
	if err := b.Set("frequency", freq); err != nil {
		return err
	}
	auto := patchBoolDefault(b, "auto_enabled", true)
	if err := b.Set("auto_enabled", auto); err != nil {
		return err
	}
	next := patchStr(b, "next_run_on")
	occ := patchStr(b, "occurred_on")
	if occ == "" {
		occ = next
	}
	if occ == "" {
		occ = today
	}
	t, err := httpx.Date(occ, time.DateOnly)
	if err != nil {
		return err
	}
	anchor := patchInt(b, "anchor_day")
	if anchor < 1 || anchor > 31 {
		anchor = t.Day()
	}
	if err := b.Set("anchor_day", anchor); err != nil {
		return err
	}
	if next == "" || (wasPaused && auto) {
		if next == "" {
			next = occ
		}
		s, err := newRecurringSchedule(next, freq, anchor)
		if err != nil {
			return err
		}
		next = s.at(s.through(today))
	} else if _, err := httpx.Date(next, time.DateOnly); err != nil {
		return err
	}
	return b.Set("next_run_on", next)
}

func storeRecurring(q db.Query, id int64, b httpx.Patch) error {
	raw, err := json.Marshal(b)
	if err != nil {
		return err
	}
	_, err = q.Exec("update recurring set body=? where id=?", string(raw), id)
	return err
}

func advanceRuleIfDue(c *httpx.C, id int64, b httpx.Patch, today string) error {
	next := patchStr(b, "next_run_on")
	if !patchBoolDefault(b, "auto_enabled", true) || next == "" || next > today {
		return nil
	}
	s, err := newRecurringSchedule(next, patchStr(b, "frequency"), patchInt(b, "anchor_day"))
	if err != nil {
		return err
	}
	if err := b.Set("next_run_on", s.at(s.through(today))); err != nil {
		return err
	}
	if err := b.Set("last_run_on", today); err != nil {
		return err
	}
	if err := storeRecurring(c.Q, id, b); err != nil {
		return err
	}
	uid, err := db.EnsureSyncUID(c.Q, "recurring", id)
	if err != nil {
		return err
	}
	return appendLibrarySync(c, "recurring", id, uid, "upsert", b)
}

// RunDueRecurring executes all enabled recurring rules due on or before now.
func RunDueRecurring(ctx context.Context, d *db.DB, now time.Time) (int, error) {
	today := now.Format(time.DateOnly)
	rows, err := db.Select[stored](d.RO, "select * from recurring order by id")
	if err != nil {
		return 0, err
	}
	executed := 0
	var runErr error
	for _, row := range rows {
		var b httpx.Patch
		if json.Unmarshal([]byte(row.Body), &b) != nil || b == nil {
			continue
		}
		if !patchBoolDefault(b, "auto_enabled", true) {
			continue
		}
		next := patchStr(b, "next_run_on")
		if next == "" || next > today {
			continue
		}
		freq := patchStr(b, "frequency")
		if freq == "" {
			freq = "monthly"
		}
		anchor := patchInt(b, "anchor_day")
		if anchor < 1 || anchor > 31 {
			if t, e := time.Parse(time.DateOnly, next); e == nil {
				anchor = t.Day()
			}
		}
		for step := 0; step < 12 && next != "" && next <= today; step++ {
			due := next
			if err := b.Set("occurred_on", due); err != nil {
				break
			}
			v, err := inputFrom(b)
			if err != nil {
				break
			}
			nextDate := AdvanceDate(due, freq, anchor)
			if nextDate == "" || nextDate <= due {
				break
			}
			if err := b.Set("next_run_on", nextDate); err != nil {
				break
			}
			if err := b.Set("last_run_on", due); err != nil {
				break
			}
			raw, err := json.Marshal(b)
			if err != nil {
				break
			}
			var created Transaction
			txErr := d.WithTx(ctx, func(tx *db.Tx) error {
				// Claim exactly the state read above. A pause, edit, deletion or
				// another worker advancing this rule invalidates the claim.
				result, e := tx.Exec("update recurring set body=? where id=? and body=?", string(raw), row.ID, row.Body)
				if e != nil {
					return e
				}
				if n, e := result.RowsAffected(); e != nil || n == 0 {
					return e
				}
				c := &httpx.C{Q: tx, DB: d, Now: now}
				uid, e := db.EnsureSyncUID(c.Q, "recurring", row.ID)
				if e != nil {
					return e
				}
				if e = appendLibrarySync(c, "recurring", row.ID, uid, "upsert", b); e != nil {
					return e
				}
				v.ForceDuplicate = true
				created, e = write(c, 0, v)
				if e != nil {
					return e
				}
				name := patchStr(b, "name")
				if name == "" {
					name = created.Remark
				}
				line := fmt.Sprintf("• %s：%s ¥%d.%02d", due, name, created.AmountCents/100, created.AmountCents%100)
				return notifications.QueueRecurring(c, line)
			})
			if txErr != nil || created.ID == 0 {
				runErr = errors.Join(runErr, txErr)
				break
			}
			row.Body = string(raw)
			executed++
			next = nextDate
		}
	}
	if executed > 0 {
		notifications.Wake(d)
	}
	return executed, runErr
}
