package analytics

import (
	"cmp"
	"maps"
	"slices"

	"sky-ledger/internal/modules/ledger"
	"sky-ledger/internal/platform/db"
)

const sums = "coalesce(sum(amount_cents) filter(where type='income' and exclude_from_stats=0 and refund_of_id is null),0) income_cents,coalesce(sum(case when type='expense' and exclude_from_stats=0 then amount_cents when type='income' and refund_of_id is not null and exclude_from_stats=0 then -amount_cents else 0 end),0) expense_cents"

func totals(q db.Query, v string) (Totals, error) {
	return totalsRange(q, v, v+"-99")
}

func totalsRange(q db.Query, start, end string) (Totals, error) {
	return db.One[Totals](q, "select count(*) tx_count,"+sums+" from transactions where occurred_on between ? and ?", start, end)
}

func grouped(q db.Query, start, end string, width int) ([]Point, error) {
	return db.Select[Point](q, "select substr(occurred_on,1,?) label,count(*) tx_count,"+sums+" from transactions where occurred_on between ? and ? group by label", width, start, end)
}

func categories(q db.Query, v, typ string) ([]Category, error) {
	return categoriesRange(q, v, v+"-99", typ)
}

func categoriesRange(q db.Query, start, end, typ string) ([]Category, error) {
	entries, err := ledger.SummarizeCategories(q, start, end)
	if err != nil {
		return nil, err
	}
	return filterCategorySummaries(entries, typ), nil
}

func filterCategorySummaries(entries []ledger.CategorySummary, typ string) []Category {
	byID := map[int64]Category{}
	for _, entry := range entries {
		if entry.Type != typ || entry.AmountCents == 0 {
			continue
		}
		var id int64
		if entry.CategoryID != nil {
			id = *entry.CategoryID
		}
		byID[id] = Category{
			CategoryID:    entry.CategoryID,
			Name:          entry.CategoryName,
			Icon:          entry.CategoryIcon,
			CategoryColor: entry.CategoryColor,
			AmountCents:   entry.AmountCents,
			TxCount:       entry.TxCount,
		}
	}
	ids := slices.Sorted(maps.Keys(byID))
	out := make([]Category, 0, len(ids))
	for _, id := range ids {
		out = append(out, byID[id])
	}
	slices.SortStableFunc(out, func(a, b Category) int { return cmp.Compare(b.AmountCents, a.AmountCents) })
	return out
}
