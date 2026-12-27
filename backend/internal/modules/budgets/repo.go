package budgets

import (
	"sky-ledger/internal/platform/allocation"
	"sky-ledger/internal/platform/db"
)

func monthly(q db.Query, v string) (Budget, error) {
	return db.One[Budget](q, "select coalesce(max(id),0) id,coalesce(max(limit_cents),0) limit_cents from budgets where month=? and category_id is null", v)
}

func categories(q db.Query, v string) ([]Category, error) {
	rows, err := db.Select[Category](q, `select b.id,b.limit_cents,b.category_id,k.name category_name,k.icon category_icon,coalesce(k.color,'') category_color
		from budgets b join categories k on k.id=b.category_id where b.month=? order by b.id`, v)
	if err != nil || len(rows) == 0 {
		return rows, err
	}
	net, err := allocation.MonthlyExpenses(q, v)
	if err != nil {
		return nil, err
	}
	for i, c := range rows {
		rows[i].SpentCents = max(0, net[c.CategoryID])
	}
	return rows, nil
}

func upsert(q db.Query, b input) (row, error) {
	return db.One[row](q, "insert into budgets(month,category_id,limit_cents) values(?,?,?) on conflict (month,(coalesce(category_id,0))) do update set limit_cents=excluded.limit_cents returning *", b.Month, b.CategoryID, b.LimitCents)
}
