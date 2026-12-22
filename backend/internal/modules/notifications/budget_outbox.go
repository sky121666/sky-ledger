package notifications

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"slices"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/httpx"
	"sky-ledger/internal/platform/money"
)

const budgetCheck = "budget_check"

type budgetScope struct {
	Month      string  `json:"month"`
	Monthly    bool    `json:"monthly"`
	Categories []int64 `json:"categories,omitempty"`
}

// QueueBudgetCheck records only the affected scope. The worker sees all changes
// from this commit, including later splits and refunds in a batch.
func QueueBudgetCheck(c *httpx.C, occurredOn string, monthly bool, ids []int64) error {
	if c.DB == nil || len(occurredOn) < 7 || (!monthly && len(ids) == 0) {
		return nil
	}
	ids = slices.Clone(ids)
	slices.Sort(ids)
	raw, err := json.Marshal(budgetScope{occurredOn[:7], monthly, slices.Compact(ids)})
	if err != nil {
		return err
	}
	return queue(c, notificationJob{EventKey: budgetCheck + ":" + string(raw), Event: budgetCheck, Body: string(raw)})
}

func evaluateBudget(ctx context.Context, d *db.DB, job notificationJob) ([]notificationJob, error) {
	var scope budgetScope
	if err := json.Unmarshal([]byte(job.Body), &scope); err != nil {
		return nil, err
	}
	opts := &sql.TxOptions{ReadOnly: true}
	if db.IsPostgres(d.RO) {
		opts.Isolation = sql.LevelRepeatableRead
	}
	tx, err := d.RO.BeginTx(ctx, opts)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	var jobs []notificationJob
	if scope.Monthly {
		j, err := monthlyAlert(tx, scope.Month)
		if err != nil {
			return nil, err
		}
		if j != nil {
			jobs = append(jobs, *j)
		}
	}
	if len(scope.Categories) == 0 {
		return jobs, nil
	}
	selected := make(map[int64]bool, len(scope.Categories))
	for _, id := range scope.Categories {
		selected[id] = true
	}
	alerts, err := categoryAlerts(tx, scope.Month, selected)
	if err != nil {
		return nil, err
	}
	for _, a := range alerts {
		if a.spent <= a.Limit {
			continue
		}
		jobs = append(jobs, notificationJob{
			EventKey: fmt.Sprintf("realtime_budget:cat:%d:%s", a.ID, scope.Month), Event: "budget_alert",
			Title: "分类预算超支 · " + a.Name,
			Body:  fmt.Sprintf("%s分类本月已超支（%d%%）\n已花 %s / 限额 %s", a.Name, a.percent, moneyStr(a.spent), moneyStr(a.Limit)),
		})
	}
	return jobs, nil
}

func monthlyAlert(q db.Query, month string) (*notificationJob, error) {
	var limit, spent int64
	if err := q.QueryRow("select coalesce(sum(limit_cents),0) from budgets where month=? and category_id is null", month).Scan(&limit); err != nil || limit <= 0 {
		return nil, err
	}
	if err := q.QueryRow(`select coalesce(sum(case when type='expense' then amount_cents
		when type='income' and refund_of_id is not null then -amount_cents else 0 end),0)
		from transactions where exclude_from_stats=0 and substr(occurred_on,1,7)=?`, month).Scan(&spent); err != nil || spent <= limit {
		return nil, err
	}
	pct, err := money.Ratio(spent, limit, 100)
	if err != nil {
		return nil, err
	}
	return &notificationJob{
		EventKey: "realtime_budget:monthly:" + month, Event: "budget_alert",
		Title: "预算超支提醒 · " + month,
		Body:  fmt.Sprintf("本月总预算已超支（%d%%）\n已花 %s / 限额 %s", pct, moneyStr(spent), moneyStr(limit)),
	}, nil
}
