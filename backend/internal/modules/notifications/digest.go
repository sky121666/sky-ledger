package notifications

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
	"time"

	"sky-ledger/internal/platform/allocation"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/installment"
	"sky-ledger/internal/platform/money"
)

func moneyStr(cents int64) string {
	neg := ""
	if cents < 0 {
		neg = "-"
		cents = -cents
	}
	return fmt.Sprintf("%s¥%d.%02d", neg, cents/100, cents%100)
}

func buildDigest(q db.Query, now time.Time, events []string) (string, string, bool, error) {
	want := map[string]bool{}
	for _, ev := range events {
		want[ev] = true
	}
	today := now.Format(time.DateOnly)
	month := now.Format("2006-01")
	var lines []string

	if want["budget_alert"] {
		var limit, spent int64
		_ = q.QueryRow("select coalesce(sum(limit_cents),0) from budgets where month=? and category_id is null", month).Scan(&limit)
		_ = q.QueryRow("select coalesce(sum(case when type='expense' and exclude_from_stats=0 then amount_cents when type='income' and refund_of_id is not null and exclude_from_stats=0 then -amount_cents else 0 end),0) from transactions where substr(occurred_on,1,7)=?", month).Scan(&spent)
		if spent < 0 {
			spent = 0
		}
		if limit > 0 {
			pct := spent * 100 / limit
			if pct >= 85 {
				label := "接近上限"
				if pct > 100 {
					label = "已超支"
				}
				lines = append(lines, fmt.Sprintf("• 预算预警：%s（%d%%），已花 %s / 总额 %s", label, pct, moneyStr(spent), moneyStr(limit)))
			}
		}
		alerts, err := categoryAlerts(q, month, nil)
		if err != nil {
			return "", "", false, err
		}
		for _, alert := range alerts {
			label := "接近上限"
			if alert.spent > alert.Limit {
				label = "已超支"
			}
			lines = append(lines, fmt.Sprintf("• 分类预算：%s%s（%d%%），已花 %s / 限额 %s", alert.Name, label, alert.percent, moneyStr(alert.spent), moneyStr(alert.Limit)))
		}
	}

	if want["inventory_expiry"] {
		soon := now.AddDate(0, 0, 7).Format(time.DateOnly)
		stamp := now.UTC().Format(time.RFC3339)
		var expired, expiring, restock int64
		_ = q.QueryRow(`with earliest as (select item_id,min(expires_on) exp from batches where quantity>0 and expires_on<>'' group by item_id)
		 select count(*) filter(where exp<?), count(*) filter(where exp between ? and ?)
		 from earliest join inventory_items i on i.id=item_id where i.snoozed_until<=?`, today, today, soon, stamp).Scan(&expired, &expiring)
		_ = q.QueryRow("select count(*) from inventory_items where needs_restock=1 and snoozed_until<=?", stamp).Scan(&restock)
		if expired+expiring+restock > 0 {
			lines = append(lines, fmt.Sprintf("• 物品提醒：过期 %d 件 · 7天临期 %d 件 · 待买 %d 件", expired, expiring, restock))
		}
	}

	if want["liability_due"] {
		soon := now.AddDate(0, 0, 3).Format(time.DateOnly)
		active, err := db.Select[installment.Schedule](q, `select total_cents,remaining_cents,installment_cents,total_periods,paid_periods,due_day,next_due_date
			from plans where status='active' and remaining_cents>0 and next_due_date<>''`)
		if err != nil {
			return "", "", false, err
		}
		dueCount, dueCents, err := installment.DueBetween(active, "", soon)
		if err != nil {
			return "", "", false, err
		}
		if dueCount > 0 {
			lines = append(lines, fmt.Sprintf("• 到期还款：%d 笔分期近期应还，合计 %s", dueCount, moneyStr(dueCents)))
		}
	}

	if want["daily_summary"] {
		var todayExp, monthInc, monthExp int64
		_ = q.QueryRow("select coalesce(sum(case when type='expense' and exclude_from_stats=0 then amount_cents when type='income' and refund_of_id is not null and exclude_from_stats=0 then -amount_cents else 0 end),0) from transactions where occurred_on=?", today).Scan(&todayExp)
		_ = q.QueryRow("select coalesce(sum(case when type='income' and exclude_from_stats=0 and refund_of_id is null then amount_cents else 0 end),0), coalesce(sum(case when type='expense' and exclude_from_stats=0 then amount_cents when type='income' and refund_of_id is not null and exclude_from_stats=0 then -amount_cents else 0 end),0) from transactions where substr(occurred_on,1,7)=?", month).Scan(&monthInc, &monthExp)
		lines = append(lines, fmt.Sprintf("• 今日支出：%s", moneyStr(todayExp)))
		lines = append(lines, fmt.Sprintf("• 本月收支：收入 %s · 支出 %s · 结余 %s", moneyStr(monthInc), moneyStr(monthExp), moneyStr(monthInc-monthExp)))
	}

	if len(lines) == 0 {
		return "", "", false, nil
	}
	return "sky账本提醒 · " + today, strings.Join(lines, "\n"), true, nil
}

func dispatchDue(ctx context.Context, d *db.DB, now time.Time, manual bool) (DispatchResult, error) {
	var res DispatchResult
	var chs []Channel
	var cfgs []map[string]any
	err := d.RO.PingContext(ctx)
	if err != nil {
		return res, err
	}
	tx, err := d.RO.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return res, err
	}
	chs, cfgs, err = listRawChannels(tx)
	_ = tx.Rollback()
	if err != nil {
		return res, err
	}
	res.Total = len(chs)
	today := now.Format(time.DateOnly)
	stamp := now.UTC().Format(time.RFC3339)

	for i, ch := range chs {
		if !manual {
			if ch.ScheduleHour < 0 || ch.ScheduleHour > now.Hour() {
				res.Skipped++
				continue
			}
			already, _ := sentToday(d.RO, ch.ID, today)
			if already {
				res.Skipped++
				continue
			}
		}
		roTx, err := d.RO.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
		if err != nil {
			res.Failed++
			continue
		}
		title, body, hasItems, err := buildDigest(roTx, now, ch.Events)
		_ = roTx.Rollback()
		if err != nil || !hasItems {
			res.Skipped++
			continue
		}
		ms, sendErr := deliverWithRetry(ctx, ch.Type, cfgs[i], "daily_digest", title, body)
		status, errMsg := "sent", ""
		if sendErr != nil {
			status, errMsg = "failed", sendErr.Error()
			errMsg = sanitizeError(errMsg, cfgs[i])
			res.Failed++
		} else {
			res.Sent++
		}
		_ = d.WithTx(ctx, func(wtx *db.Tx) error {
			return recordDelivery(wtx, ch, "daily_digest", title, status, errMsg, ms, stamp)
		})
	}
	return res, nil
}

func StartScheduler(ctx context.Context, d *db.DB, stepFns ...func(context.Context, *db.DB, time.Time)) {
	run := func(now time.Time) {
		for _, fn := range stepFns {
			if fn != nil {
				fn(ctx, d, now)
			}
		}
		_, _ = dispatchDue(ctx, d, now, false)
	}
	initTimer := time.NewTimer(3 * time.Second)
	defer initTimer.Stop()
	ticker := time.NewTicker(15 * time.Minute)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case now := <-initTimer.C:
			run(now)
		case now := <-ticker.C:
			run(now)
		}
	}
}

type categoryAlert struct {
	ID             int64  `json:"id"`
	Name           string `json:"name"`
	Limit          int64  `json:"limit_cents"`
	spent, percent int64
}

func categoryAlerts(q db.Query, month string, selected map[int64]bool) ([]categoryAlert, error) {
	budgets, err := db.Select[categoryAlert](q, `select c.id,c.name,b.limit_cents from budgets b join categories c on c.id=b.category_id
		where b.month=? and b.limit_cents>0 order by c.sort_order,c.id`, month)
	if err != nil {
		return nil, err
	}
	var net map[int64]int64
	var alerts []categoryAlert
	for _, b := range budgets {
		if selected != nil && !selected[b.ID] {
			continue
		}
		if net == nil {
			net, err = allocation.MonthlyExpenses(q, month)
			if err != nil {
				return nil, err
			}
		}
		b.spent = max(0, net[b.ID])
		b.percent, err = money.Ratio(b.spent, b.Limit, 100)
		if err != nil {
			return nil, err
		}
		if b.percent >= 85 {
			alerts = append(alerts, b)
		}
	}
	return alerts, nil
}
