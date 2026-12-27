package widgets

import (
	"time"

	"sky-ledger/internal/modules/inventory"
	"sky-ledger/internal/modules/liabilities"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/httpx"
)

func recentRows(q db.Query, v string) ([]recent, error) {
	return db.Select[recent](q, `select t.id,t.client_key,t.type,t.amount_cents,t.occurred_on,t.remark,coalesce(k.name,ok.name,'') category_name,coalesce(k.icon,ok.icon,'') category_icon,coalesce(k.color,ok.color,'') category_color,a.name account_name,coalesce(ta.name,'') to_account_name from transactions t join accounts a on a.id=t.account_id left join accounts ta on ta.id=t.to_account_id left join categories k on k.id=t.category_id left join transactions orig on orig.id=t.refund_of_id left join categories ok on ok.id=orig.category_id where t.occurred_on between ? and ? order by t.occurred_on desc,t.id desc limit 5`, v, v+"-99")
}

func previews(q db.Query) ([]preview, error) {
	return db.Select[preview](q, "select id,name,type,icon,balance_cents,type in ('credit','loan') is_liability from accounts where is_archived=0 order by sort_order,id limit 6")
}

func loadAlerts(c *httpx.C) (alerts, error) {
	counts, e := inventory.Counts(c)
	if e != nil {
		return alerts{}, e
	}
	due, e := liabilities.Upcoming(c)
	return alerts{counts, due}, e
}

func goalPreviews(q db.Query) ([]goalPreview, error) {
	return db.Select[goalPreview](q, `with progress as (
 select g.id,g.name,g.target_cents,g.due_on,coalesce(sum(e.amount_cents),0) saved_cents
 from savings_goals g left join savings_entries e on e.goal_id=g.id and e.revoked=0
 group by g.id,g.name,g.target_cents,g.due_on)
 select *,saved_cents=target_cents completed from progress
 order by completed,due_on='',due_on,id desc limit 3`)
}

func monthTotals(q db.Query, previous, month string) (bundle, error) {
	// Match analytics.Summarize: exclusions affect amounts only, not activity.
	const stmt = `select count(*) filter(where in_month),
 count(distinct occurred_on) filter(where in_month),
 coalesce(sum(income) filter(where in_month),0),
 coalesce(sum(expense) filter(where in_month),0),
 coalesce(sum(income) filter(where not in_month),0),
 coalesce(sum(expense) filter(where not in_month),0)
 from (
 select occurred_on, occurred_on>=? as in_month,
 case when type='income' and exclude_from_stats=0 and refund_of_id is null then amount_cents else 0 end as income,
 case when type='expense' and exclude_from_stats=0 then amount_cents
      when type='income' and exclude_from_stats=0 and refund_of_id is not null then -amount_cents
      else 0 end as expense
 from transactions where occurred_on between ? and ?
 ) as flows`
	var b bundle
	e := q.QueryRow(stmt, month, previous, month+"-99").Scan(&b.TxCount, &b.ActiveDays,
		&b.MonthIncomeCents, &b.MonthExpenseCents, &b.PrevMonthIncomeCents, &b.PrevMonthExpenseCents)
	return b, e
}

const streakPageSize = 4096

func streakDays(c *httpx.C) (int64, error) {
	next, bound := c.Now, c.Today()
	var days int64
	op := "<="
	for {
		rows, e := c.Q.Query("select occurred_on from transactions where occurred_on"+op+"? group by occurred_on order by occurred_on desc limit ?", bound, streakPageSize)
		if e != nil {
			return 0, e
		}
		start := days
		for rows.Next() {
			if e = rows.Scan(&bound); e != nil {
				rows.Close()
				return 0, e
			}
			if days == 0 && bound != c.Today() {
				next = next.AddDate(0, 0, -1)
			}
			if bound != next.Format(time.DateOnly) {
				return days, rows.Close()
			}
			days++
			next = next.AddDate(0, 0, -1)
		}
		if e = rows.Err(); e != nil || days-start < streakPageSize {
			return days, e
		}
		op = "<"
	}
}
