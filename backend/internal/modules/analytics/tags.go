package analytics

import (
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/money"
)

type Tag struct {
	Tag         string  `json:"tag"`
	AmountCents int64   `json:"amount_cents"`
	Percent     float64 `json:"percent"`
	TxCount     int64   `json:"tx_count"`
}

type TagBreakdown struct {
	TotalCents int64 `json:"total_cents"`
	Items      []Tag `json:"items"`
}

func TagStats(q db.Query, v, typ string) (TagBreakdown, error) {
	return TagStatsRange(q, v, v+"-99", typ)
}

func TagStatsRange(q db.Query, start, end, typ string) (TagBreakdown, error) {
	b := TagBreakdown{Items: []Tag{}}
	var filter, amount, count string
	switch typ {
	case "income":
		filter = "t.type='income' and t.refund_of_id is null"
		amount = "t.amount_cents"
		count = "count(*)"
	case "expense":
		filter = "(t.type='expense' or (t.type='income' and t.refund_of_id is not null))"
		amount = "case when t.type='expense' then t.amount_cents else -t.amount_cents end"
		count = "count(*) filter(where type='expense')"
	default:
		return b, errs.Invalid()
	}
	trimVal := func(expr string) string {
		if db.IsPostgres(q) {
			return "btrim(" + expr + ", E' \t\r\n')"
		}
		return "trim(" + expr + ", char(9,10,13,32))"
	}
	hasOwnTag := `exists(select 1 from json_each(coalesce(nullif(t.tags,''),'[]')) own where ` + trimVal("own.value") + `<>'')`
	effective := `case when t.type='income' and t.refund_of_id is not null and not ` + hasOwnTag + ` then coalesce(nullif(orig.tags,''),'[]') else coalesce(nullif(t.tags,''),'[]') end`
	expand := "cross join json_each(" + effective + ") as tg"
	if db.IsPostgres(q) {
		hasOwnTag = `exists(select 1 from jsonb_array_elements_text(coalesce(nullif(t.tags,''),'[]')::jsonb) own(value) where ` + trimVal("own.value") + `<>'')`
		effective = `case when t.type='income' and t.refund_of_id is not null and not ` + hasOwnTag + ` then coalesce(nullif(orig.tags,''),'[]') else coalesce(nullif(t.tags,''),'[]') end`
		expand = "cross join lateral jsonb_array_elements_text((" + effective + ")::jsonb) as tg(value)"
	}
	tagExpr := trimVal("tg.value")
	stmt := `with tagged as (
 select distinct t.id,t.type,` + tagExpr + ` tag,` + amount + ` amount
 from transactions t left join transactions orig on orig.id=t.refund_of_id
 ` + expand + `
 where t.exclude_from_stats=0 and t.occurred_on between ? and ?
 and ` + filter + ` and ` + tagExpr + `<>''
 ) select tag,sum(amount) amount_cents,` + count + ` tx_count
 from tagged group by tag having sum(amount)<>0 order by amount_cents desc,tag asc`
	rows, e := db.Select[Tag](q, stmt, start, end)
	if e != nil {
		return b, e
	}
	b.Items = make([]Tag, 0, len(rows))
	var positive int64
	for _, r := range rows {
		b.Items = append(b.Items, r)
		b.TotalCents, e = money.Add(b.TotalCents, r.AmountCents)
		if e != nil {
			return b, e
		}
		if r.AmountCents > 0 {
			positive, e = money.Add(positive, r.AmountCents)
			if e != nil {
				return b, e
			}
		}
	}
	for i, r := range b.Items {
		if r.AmountCents <= 0 {
			continue
		}
		n, e := money.Ratio(r.AmountCents, positive, 1000)
		if e != nil {
			return b, e
		}
		b.Items[i].Percent = float64(n) / 10
	}
	return b, nil
}
