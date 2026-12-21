package analytics

import (
	"sky-ledger/internal/platform/db"
)

const sums = "coalesce(sum(amount_cents) filter(where type='income'),0) income_cents,coalesce(sum(amount_cents) filter(where type='expense'),0) expense_cents"

func totals(q db.Query, v string) (Totals, error) {
	return db.One[Totals](q, "select count(*) tx_count,"+sums+" from transactions where occurred_on between ? and ?", v, v+"-99")
}

func grouped(q db.Query, start, end string, width int) ([]Point, error) {
	return db.Select[Point](q, "select substr(occurred_on,1,?) label,"+sums+" from transactions where occurred_on between ? and ? group by label", width, start, end)
}

func categories(q db.Query, v, typ string) ([]Category, error) {
	return db.Select[Category](q, `select category_id,coalesce(name,'未分类') name,coalesce(icon,'circle') icon,sum(amount_cents) amount_cents,count(*) tx_count from transactions t left join categories k on k.id=t.category_id where t.type=? and occurred_on between ? and ? group by category_id,k.name,k.icon order by amount_cents desc,category_id`, typ, v, v+"-99")
}
