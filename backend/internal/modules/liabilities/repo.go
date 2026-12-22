package liabilities

import (
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
	"sky-ledger/internal/platform/installment"
	"sky-ledger/internal/platform/money"
)

const plans = "select p.*,coalesce(a.name,'') account_name from plans p left join accounts a on p.account_id=a.id "

func listPlans(q db.Query) ([]Plan, error) {
	rows, err := db.Select[Plan](q, plans+"order by p.id desc")
	for i := range rows {
		rows[i].Schedule = rows[i].Current()
	}
	return rows, err
}

func activeSchedules(q db.Query) ([]installment.Schedule, error) {
	return db.Select[installment.Schedule](q, `select total_cents,remaining_cents,installment_cents,total_periods,paid_periods,due_day,next_due_date
		from plans where status='active' and remaining_cents>0`)
}

func Upcoming(c *httpx.C) (Due, error) {
	rows, e := activeSchedules(c.Q)
	if e != nil {
		return Due{}, e
	}
	count, cents, e := installment.DueBetween(rows, c.Today(), c.Today()[:7]+"-31")
	return Due{UpcomingBillsCount: count, UpcomingBillsCents: cents}, e
}

func overview(c *httpx.C) (any, error) {
	rows, e := activeSchedules(c.Q)
	if e != nil {
		return nil, e
	}
	m := Overview{ActivePlansCount: int64(len(rows))}
	for _, row := range rows {
		m.TotalRemainingDebtCents, e = money.Add(m.TotalRemainingDebtCents, row.RemainingCents)
		if e != nil {
			return nil, e
		}
	}
	month := c.Today()[:7]
	_, m.MonthlyDueCents, e = installment.DueBetween(rows, month, month+"-31")
	if e != nil {
		return nil, e
	}
	e = c.Q.QueryRow("select coalesce(sum(remaining_cents) filter(where direction='lent'),0),coalesce(sum(remaining_cents) filter(where direction='borrowed'),0) from lendings where status='open'").Scan(&m.ReceivableCents, &m.PayableCents)
	return m, e
}

func lendings(q db.Query, id int64) ([]Lending, error) {
	where, recordWhere := "", ""
	var args []any
	if id != 0 {
		where = " where id=?"
		recordWhere = " where lending_id=?"
		args = append(args, id)
	}
	rows, e := db.Select[Lending](q, "select * from lendings"+where+" order by id desc", args...)
	if e != nil {
		return nil, e
	}
	records, e := db.Select[Record](q, "select * from records"+recordWhere+" order by occurred_on desc,id desc", args...)
	if e != nil {
		return nil, e
	}
	grouped := map[int64][]Record{}
	for _, r := range records {
		grouped[r.LendingID] = append(grouped[r.LendingID], r)
	}
	for i, r := range rows {
		rows[i].Records = append([]Record{}, grouped[r.ID]...)
	}
	return rows, nil
}

func lending(q db.Query, id int64) (Lending, error) {
	rows, e := lendings(q, id)
	if e != nil {
		return Lending{}, e
	}
	if len(rows) == 0 {
		return Lending{}, errs.NotFound("借贷不存在")
	}
	return rows[0], nil
}

func lendingForUpdate(q db.Query, id int64) (Lending, error) {
	if db.IsPostgres(q) {
		var locked int64
		if e := q.QueryRow("select id from lendings where id=? for update", id).Scan(&locked); e != nil {
			return Lending{}, e
		}
	}
	return lending(q, id)
}

func plan(q db.Query, id int64) (Plan, error) { return db.One[Plan](q, plans+"where p.id=?", id) }

func planForUpdate(q db.Query, id int64) (Plan, error) {
	if db.IsPostgres(q) {
		var locked int64
		if e := q.QueryRow("select id from plans where id=? for update", id).Scan(&locked); e != nil {
			return Plan{}, e
		}
	}
	return plan(q, id)
}
