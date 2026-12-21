package analytics

import (
	"sky-ledger/internal/platform/db"
)

const sums = "coalesce(sum(amount_cents) filter(where type='income' and exclude_from_stats=0 and refund_of_id is null),0) income_cents,coalesce(sum(case when type='expense' and exclude_from_stats=0 then amount_cents when type='income' and refund_of_id is not null and exclude_from_stats=0 then -amount_cents else 0 end),0) expense_cents"

func totals(q db.Query, v string) (Totals, error) {
	return db.One[Totals](q, "select count(*) tx_count,"+sums+" from transactions where occurred_on between ? and ?", v, v+"-99")
}

func grouped(q db.Query, start, end string, width int) ([]Point, error) {
	return db.Select[Point](q, "select substr(occurred_on,1,?) label,count(*) tx_count,"+sums+" from transactions where occurred_on between ? and ? group by label", width, start, end)
}

func categories(q db.Query, v, typ string) ([]Category, error) {
	if typ == "income" {
		return db.Select[Category](q, `select category_id,coalesce(name,'未分类') name,coalesce(icon,'circle') icon,sum(amount_cents) amount_cents,count(*) tx_count from transactions t left join categories k on k.id=t.category_id where t.type='income' and t.exclude_from_stats=0 and t.refund_of_id is null and t.occurred_on between ? and ? group by category_id,k.name,k.icon order by amount_cents desc,category_id`, v, v+"-99")
	}
	return db.Select[Category](q, `select coalesce(k.id,ok.id) category_id,coalesce(k.name,ok.name,'未分类') name,coalesce(k.icon,ok.icon,'circle') icon,sum(case when t.type='expense' then t.amount_cents else -t.amount_cents end) amount_cents,count(*) filter(where t.type='expense') tx_count from transactions t left join transactions orig on orig.id=t.refund_of_id left join categories k on k.id=t.category_id left join categories ok on ok.id=orig.category_id where t.exclude_from_stats=0 and (t.type='expense' or (t.type='income' and t.refund_of_id is not null)) and t.occurred_on between ? and ? group by coalesce(k.id,ok.id),coalesce(k.name,ok.name,'未分类'),coalesce(k.icon,ok.icon,'circle') having sum(case when t.type='expense' then t.amount_cents else -t.amount_cents end)<>0 order by amount_cents desc,category_id`, v, v+"-99")
}
