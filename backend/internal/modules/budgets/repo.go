package budgets

import (
	"sky-ledger/internal/platform/db"
)

func monthly(q db.Query, v string) (Budget, error) {
	return db.One[Budget](q, "select coalesce(max(id),0) id,coalesce(max(limit_cents),0) limit_cents from budgets where month=? and category_id is null", v)
}

func categories(q db.Query, v string) ([]Category, error) {
	return db.Select[Category](q, `with spent as (select category_id,sum(amount_cents) amount from transactions where type='expense' and occurred_on between ? and ? group by category_id)
 select b.id,b.limit_cents,b.category_id,k.name category_name,k.icon category_icon,coalesce(s.amount,0) spent_cents from budgets b join categories k on k.id=b.category_id left join spent s on s.category_id=b.category_id where b.month=? order by b.id`, v, v+"-99", v)
}

func upsert(q db.Query, b input) (row, error) {
	return db.One[row](q, "insert into budgets(month,category_id,limit_cents) values(?,?,?) on conflict (month,(coalesce(category_id,0))) do update set limit_cents=excluded.limit_cents returning *", b.Month, b.CategoryID, b.LimitCents)
}
