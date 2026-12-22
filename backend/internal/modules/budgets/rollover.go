package budgets

import (
	"encoding/json"

	"sky-ledger/internal/platform/confirmation"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"

	"github.com/gin-gonic/gin"
)

type rolloverItem struct {
	BudgetID   int64  `json:"budget_id"`
	CategoryID int64  `json:"category_id"`
	Name       string `json:"name"`
	Limit      int64  `json:"limit_cents"`
	Spent      int64  `json:"spent_cents"`
	Amount     int64  `json:"amount_cents"`
	Applied    int64  `json:"applied_cents"`
	TargetID   int64  `json:"target_id"`
	Before     int64  `json:"before_cents"`
	After      int64  `json:"after_cents"`
}

type rolloverPreview struct {
	Month     string         `json:"month"`
	NextMonth string         `json:"next_month"`
	Items     []rolloverItem `json:"items"`
	Token     string         `json:"preview_token"`
}

func rollover(c *httpx.C, month string) (*rolloverPreview, error) {
	start, err := httpx.Date(month, "2006-01")
	if err != nil || start.Year() < 1 || month >= c.Today()[:7] {
		return nil, errs.BadRequest("请选择已结束的月份")
	}
	next := start.AddDate(0, 1, 0).Format("2006-01")
	current, err := loadBudgets(c, month)
	if err != nil {
		return nil, err
	}
	targets, err := db.Select[rolloverItem](c.Q, `select id target_id,coalesce(category_id,0) category_id,limit_cents before_cents from budgets where month=?`, next)
	if err != nil {
		return nil, err
	}
	past, err := db.Select[rolloverItem](c.Q, `select scope category_id,amount_cents applied_cents from budget_rollovers where source_month=?`, month)
	if err != nil {
		return nil, err
	}
	dest := map[int64]rolloverItem{}
	for _, t := range targets {
		dest[t.CategoryID] = t
	}
	applied := map[int64]int64{}
	for _, t := range past {
		applied[t.CategoryID] = t.Applied
	}
	p := &rolloverPreview{Month: month, NextMonth: next, Items: []rolloverItem{}}
	items := current.Categories
	if current.Monthly.ID > 0 {
		items = append([]Category{{Budget: current.Monthly.Budget, CategoryName: "月度总预算"}}, items...)
	}
	for _, b := range items {
		r := dest[b.CategoryID]
		r.BudgetID, r.CategoryID, r.Name = b.ID, b.CategoryID, b.CategoryName
		r.Limit, r.Spent, r.Applied = b.LimitCents, b.SpentCents, applied[b.CategoryID]
		if r.Applied == 0 {
			r.Amount = max(0, b.RemainingCents)
		}
		if r.Limit > maxPlanCents || r.Spent > maxPlanCents || r.Amount > maxPlanCents-r.Before {
			return nil, errs.BadRequest("预算金额超出安全范围")
		}
		r.After = r.Before + r.Amount
		p.Items = append(p.Items, r)
	}
	version := confirmation.New(c.BookID, "budgets/rollover")
	if err := json.NewEncoder(version).Encode(p); err != nil {
		return nil, err
	}
	p.Token = version.Token()
	return p, nil
}

func previewRollover(c *httpx.C) (any, error) {
	prev := c.Now.AddDate(0, 0, 1-c.Now.Day()).AddDate(0, -1, 0).Format("2006-01")
	return rollover(c, c.DefaultQuery("month", prev))
}

func applyRollover(c *httpx.C) (any, error) {
	b, err := httpx.Bind[struct {
		Month   string  `json:"month"`
		Token   string  `json:"preview_token"`
		IDs     []int64 `json:"budget_ids"`
		Confirm bool    `json:"confirm"`
	}](c)
	if err != nil {
		return nil, err
	}
	if !b.Confirm || b.Token == "" || len(b.IDs) == 0 {
		return nil, errs.BadRequest("请预览并确认要结转的预算")
	}
	// Freeze the source spend (including split allocations) and the target
	// amounts for the entire check and write. SQLite already uses BEGIN IMMEDIATE.
	if db.IsPostgres(c.Q) {
		if _, err = c.Q.Exec("lock table budgets, budget_rollovers, transactions, transaction_splits, categories in share row exclusive mode nowait"); err != nil {
			return nil, errs.Conflict("账本正在更新，请重新预览")
		}
	}
	p, err := rollover(c, b.Month)
	if err != nil {
		return nil, err
	}
	if p.Token != b.Token {
		return nil, errs.Conflict("预算或支出已变化，请重新预览")
	}
	ready := map[int64]rolloverItem{}
	for _, r := range p.Items {
		if r.Amount > 0 {
			ready[r.BudgetID] = r
		}
	}
	for _, id := range b.IDs {
		r, ok := ready[id]
		if !ok {
			return nil, errs.Conflict("预算不能重复结转或没有可用余额")
		}
		delete(ready, id)
		if _, err = c.Q.Exec(`insert into budget_rollovers(source_month,scope,limit_cents,spent_cents,before_cents,amount_cents,created_at)
			values(?,?,?,?,?,?,?)`, p.Month, r.CategoryID, r.Limit, r.Spent, r.Before, r.Amount, c.Stamp()); err != nil {
			return nil, err
		}
		if r.TargetID == 0 {
			var cat *int64
			if r.CategoryID != 0 {
				cat = &r.CategoryID
			}
			_, err = c.Q.Exec("insert into budgets(month,category_id,limit_cents) values(?,?,?)", p.NextMonth, cat, r.After)
		} else {
			err = checkChanged(c.Q.Exec("update budgets set limit_cents=? where id=? and limit_cents=?", r.After, r.TargetID, r.Before))
		}
		if err != nil {
			return nil, err
		}
	}
	return gin.H{"applied": len(b.IDs), "next_month": p.NextMonth}, nil
}
