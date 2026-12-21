package liabilities

import (
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

const plans = "select p.*,coalesce(a.name,'') account_name from plans p left join accounts a on p.account_id=a.id "

func Upcoming(c *httpx.C) (Due, error) {
	return db.One[Due](c.Q, "select count(*) upcoming_bills_count,coalesce(sum(case when installment_cents<remaining_cents then installment_cents else remaining_cents end),0) upcoming_bills_cents from plans where status='active' and next_due_date between ? and ?", c.Today(), c.Today()[:7]+"-31")
}

func overview(c *httpx.C) (any, error) {
	var m Overview
	e := c.Q.QueryRow(`select count(*),coalesce(sum(remaining_cents),0),coalesce(sum(case when installment_cents<remaining_cents then installment_cents else remaining_cents end) filter(where next_due_date between ? and ?),0) from plans where status='active'`, c.Today()[:7], c.Today()[:7]+"-31").Scan(&m.ActivePlansCount, &m.TotalRemainingDebtCents, &m.MonthlyDueCents)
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
