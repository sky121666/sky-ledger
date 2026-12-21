package ledger

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"sky-ledger/internal/modules/notifications"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

func daysInMonth(year int, month time.Month) int {
	return time.Date(year, month+1, 0, 0, 0, 0, 0, time.UTC).Day()
}

// AdvanceDate moves a YYYY-MM-DD date forward by frequency while preserving monthly anchorDay.
func AdvanceDate(dateStr, freq string, anchorDay int) string {
	t, err := time.Parse(time.DateOnly, dateStr)
	if err != nil {
		return ""
	}
	switch freq {
	case "daily":
		return t.AddDate(0, 0, 1).Format(time.DateOnly)
	case "weekly":
		return t.AddDate(0, 0, 7).Format(time.DateOnly)
	default:
		if anchorDay < 1 || anchorDay > 31 {
			anchorDay = t.Day()
		}
		y, m := t.Year(), t.Month()+1
		if m > 12 {
			y++
			m = 1
		}
		d := anchorDay
		if maxD := daysInMonth(y, m); d > maxD {
			d = maxD
		}
		return fmt.Sprintf("%04d-%02d-%02d", y, m, d)
	}
}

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

func prepareRecurring(b httpx.Patch, today string) error {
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
	occ := patchStr(b, "occurred_on")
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
	next := patchStr(b, "next_run_on")
	if next == "" {
		next = occ
		if next <= today {
			for i := 0; i < 64 && next <= today; i++ {
				next = AdvanceDate(next, freq, anchor)
			}
		}
	} else if _, err := httpx.Date(next, time.DateOnly); err != nil {
		return err
	}
	return b.Set("next_run_on", next)
}

func advanceRuleIfDue(q db.Query, id int64, b httpx.Patch, today string) error {
	next := patchStr(b, "next_run_on")
	if next == "" || next > today {
		return nil
	}
	freq := patchStr(b, "frequency")
	if freq == "" {
		freq = "monthly"
	}
	anchor := patchInt(b, "anchor_day")
	if anchor < 1 || anchor > 31 {
		if t, err := time.Parse(time.DateOnly, next); err == nil {
			anchor = t.Day()
		}
	}
	for i := 0; i < 64 && next <= today; i++ {
		next = AdvanceDate(next, freq, anchor)
	}
	if err := b.Set("next_run_on", next); err != nil {
		return err
	}
	if err := b.Set("last_run_on", today); err != nil {
		return err
	}
	raw, err := json.Marshal(b)
	if err != nil {
		return err
	}
	_, err = q.Exec("update recurring set body=? where id=?", string(raw), id)
	return err
}

// RunDueRecurring executes all enabled recurring rules due on or before now.
func RunDueRecurring(ctx context.Context, d *db.DB, now time.Time) (int, error) {
	today := now.Format(time.DateOnly)
	rows, err := db.Select[stored](d.RO, "select * from recurring order by id")
	if err != nil {
		return 0, err
	}
	executed := 0
	var summaryLines []string
	var budgetChecks []struct {
		date string
		cat  *int64
	}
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
				c := &httpx.C{Q: tx, DB: d, Now: now}
				var e error
				v.ForceDuplicate = true
				created, e = write(c, 0, v)
				if e != nil {
					return e
				}
				_, e = tx.Exec("update recurring set body=? where id=?", string(raw), row.ID)
				return e
			})
			if txErr != nil {
				break
			}
			executed++
			name := patchStr(b, "name")
			if name == "" {
				name = created.Remark
			}
			summaryLines = append(summaryLines, fmt.Sprintf("• %s：%s ¥%d.%02d", due, name, created.AmountCents/100, created.AmountCents%100))
			if created.Type == "expense" {
				budgetChecks = append(budgetChecks, struct {
					date string
					cat  *int64
				}{date: created.OccurredOn, cat: created.CategoryID})
			}
			next = nextDate
		}
	}
	if executed > 0 {
		notifications.TriggerRecurringSummary(d, now, executed, strings.Join(summaryLines, "\n"))
		for _, chk := range budgetChecks {
			notifications.TriggerBudgetOver(d, now, chk.date, chk.cat)
		}
	}
	return executed, nil
}
