package ledger

import (
	"encoding/json"
	"fmt"
	"slices"
	"time"

	"sky-ledger/internal/modules/accounts"
	"sky-ledger/internal/platform/confirmation"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"

	"github.com/gin-gonic/gin"
)

type resumePlan struct {
	rule       httpx.Patch
	input      Input
	schedule   recurringSchedule
	total      int
	token      string
	duplicates map[string]bool
}

type resumeItem struct {
	Date              string `json:"occurred_on"`
	AmountCents       int64  `json:"amount_cents"`
	PossibleDuplicate bool   `json:"possible_duplicate"`
}

type resumeRequest struct {
	Token string   `json:"preview_token"`
	Dates []string `json:"dates"`
}

func loadResumePlan(c *httpx.C, submitting bool) (*resumePlan, error) {
	var r stored
	var err error
	if submitting {
		r, err = libraryForUpdate(c.Q, "recurring", c.ID)
	} else {
		r, err = db.One[stored](c.Q, "select * from recurring where id=?", c.ID)
	}
	if err != nil {
		return nil, err
	}
	var b httpx.Patch
	if json.Unmarshal([]byte(r.Body), &b) != nil || b == nil {
		return nil, errs.Invalid()
	}
	if patchBoolDefault(b, "auto_enabled", true) {
		return nil, errs.Conflict("周期规则已启用，请刷新列表")
	}
	if err := prepareRecurring(b, c.Today(), false); err != nil {
		return nil, err
	}
	v, err := inputFrom(b)
	if err != nil {
		return nil, err
	}
	s, err := newRecurringSchedule(patchStr(b, "next_run_on"), patchStr(b, "frequency"), patchInt(b, "anchor_day"))
	if err != nil {
		return nil, err
	}
	plan := &resumePlan{rule: b, input: v, schedule: s, total: s.through(c.Today()), duplicates: make(map[string]bool)}
	version := confirmation.New(c.BookID, "recurring_resume")
	fmt.Fprintf(version, "%d\n%s\n%s\n", c.ID, c.Today(), r.Body)
	if plan.total > 0 {
		// Serialize the final duplicate check with manual writes to these accounts.
		if submitting {
			ids := []int64{v.AccountID}
			if v.ToAccountID != nil {
				ids = append(ids, *v.ToAccountID)
			}
			if err := accounts.LockMany(c.Q, ids...); err != nil {
				return nil, err
			}
		}
		stmt := "select occurred_on,count(*) as matches from transactions where occurred_on between ? and ? and account_id=? and type=? and amount_cents=?"
		args := []any{s.at(0), c.Today(), v.AccountID, v.Type, v.AmountCents}
		if v.Type == "transfer" {
			stmt += " and to_account_id=?"
			args = append(args, v.ToAccountID)
		}
		rows, err := db.Select[struct {
			Date    string `json:"occurred_on"`
			Matches int64  `json:"matches"`
		}](c.Q, stmt+" group by occurred_on order by occurred_on", args...)
		if err != nil {
			return nil, err
		}
		for _, row := range rows {
			if !plan.includes(row.Date) {
				continue
			}
			plan.duplicates[row.Date] = true
			fmt.Fprintf(version, "%s %d\n", row.Date, row.Matches)
		}
	}
	plan.token = version.Token()
	return plan, nil
}

func (p *resumePlan) includes(date string) bool {
	if _, err := httpx.Date(date, time.DateOnly); err != nil {
		return false
	}
	n := p.schedule.through(date)
	return n > 0 && n <= p.total && p.schedule.at(n-1) == date
}

func previewRecurringResume(c *httpx.C) (any, error) {
	const pageSize = 60
	page, err := httpx.Positive(c.DefaultQuery("page", "1"))
	if err != nil || page > 1e6 {
		return nil, errs.Invalid()
	}
	p, err := loadResumePlan(c, false)
	if err != nil {
		return nil, err
	}
	items := make([]resumeItem, 0, pageSize)
	start := (int(page) - 1) * pageSize
	for i := start; i < min(start+pageSize, p.total); i++ {
		date := p.schedule.at(i)
		items = append(items, resumeItem{date, p.input.AmountCents, p.duplicates[date]})
	}
	return gin.H{
		"name": patchStr(p.rule, "name"), "type": p.input.Type, "account_id": p.input.AccountID,
		"to_account_id": p.input.ToAccountID, "preview_token": p.token, "next_run_on": p.schedule.at(p.total),
		"page": page, "page_size": pageSize, "total": p.total, "items": items,
	}, nil
}

func resumeRecurring(c *httpx.C) (any, error) {
	req, err := httpx.Bind[resumeRequest](c)
	if err != nil || req.Token == "" || req.Dates == nil {
		return nil, errs.Invalid()
	}
	p, err := loadResumePlan(c, true)
	if err != nil {
		return nil, err
	}
	if p.token != req.Token {
		return nil, errs.Conflict("计划或已有流水发生变化，请重新核对日期和金额")
	}
	slices.Sort(req.Dates)
	for i, date := range req.Dates {
		if !p.includes(date) || (i > 0 && req.Dates[i-1] == date) {
			return nil, errs.BadRequest("请选择清单内的日期，每天只能补记一次")
		}
	}
	v := p.input
	v.ForceDuplicate = true
	for _, date := range req.Dates {
		v.OccurredOn = date
		if _, err := write(c, 0, v); err != nil {
			return nil, err
		}
	}
	if n := len(req.Dates); n > 0 {
		if err := p.rule.Set("last_run_on", req.Dates[n-1]); err != nil {
			return nil, err
		}
	}
	next := p.schedule.at(p.total)
	if err := p.rule.Set("next_run_on", next); err != nil {
		return nil, err
	}
	if err := p.rule.Set("auto_enabled", true); err != nil {
		return nil, err
	}
	if err := storeRecurring(c.Q, c.ID, p.rule); err != nil {
		return nil, err
	}
	uid, err := db.EnsureSyncUID(c.Q, "recurring", c.ID)
	if err != nil {
		return nil, err
	}
	if err := appendLibrarySync(c, "recurring", c.ID, uid, "upsert", p.rule); err != nil {
		return nil, err
	}
	return gin.H{"executed": len(req.Dates), "next_run_on": next}, nil
}
