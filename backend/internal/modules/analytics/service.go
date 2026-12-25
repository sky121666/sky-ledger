package analytics

import (
	"time"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
	"sky-ledger/internal/platform/money"
)

func Summarize(q db.Query, v string) (Summary, error) {
	return SummarizeRange(q, v, v+"-99")
}

func SummarizeRange(q db.Query, start, end string) (Summary, error) {
	t, e := totalsRange(q, start, end)
	if e != nil {
		return Summary{}, e
	}
	b, e := difference(t.IncomeCents, t.ExpenseCents)
	if e != nil {
		return Summary{}, e
	}
	s, e := money.Ratio(b, t.IncomeCents, 10000)
	return Summary{t, b, s}, e
}

func Categories(q db.Query, v, typ string) (Breakdown, error) {
	return CategoriesRange(q, v, v+"-99", typ)
}

func CategoriesRange(q db.Query, start, end, typ string) (Breakdown, error) {
	var b Breakdown
	if !httpx.In(typ, "expense income") {
		return b, errs.Invalid()
	}
	rows, e := categoriesRange(q, start, end, typ)
	if e != nil {
		return b, e
	}
	return buildBreakdown(rows)
}

func buildBreakdown(rows []Category) (Breakdown, error) {
	var b Breakdown
	var posTotal int64
	var e error
	for _, r := range rows {
		b.TotalCents, e = money.Add(b.TotalCents, r.AmountCents)
		if e != nil {
			return b, e
		}
		if r.AmountCents > 0 {
			posTotal, e = money.Add(posTotal, r.AmountCents)
			if e != nil {
				return b, e
			}
		}
	}
	for i, r := range rows {
		if r.AmountCents <= 0 || posTotal <= 0 {
			rows[i].Percent = 0
			continue
		}
		n, e := money.Ratio(r.AmountCents, posTotal, 1000)
		if e != nil {
			return b, e
		}
		rows[i].Percent = float64(n) / 10
	}
	b.Items = rows
	return b, nil
}

func Trend(q db.Query, start time.Time, count int, monthly bool) ([]Point, error) {

	end := start.AddDate(0, 0, count-1)
	if monthly {
		end = monthStart(start).AddDate(0, count, -1)
	}
	return trendPoints(q, start, end, monthly)
}

func TrendRange(q db.Query, start, end time.Time) ([]Point, error) {
	p := period{start: start, end: end}
	return trendPoints(q, start, end, p.spanDays() > 62)
}

// Only normalize the label cursor. The SQL bounds retain partial months.
func labels(start, end time.Time, monthly bool) (int, []string) {
	layout, months, days := time.DateOnly, 0, 1
	if monthly {
		start, end = monthStart(start), monthStart(end)
		layout, months, days = "2006-01", 1, 0
	}
	var out []string
	for cur := start; !cur.After(end); cur = cur.AddDate(0, months, days) {
		out = append(out, cur.Format(layout))
	}
	return len(layout), out
}

func trendPoints(q db.Query, start, end time.Time, monthly bool) ([]Point, error) {
	width, keys := labels(start, end, monthly)
	rows, e := grouped(q, start.Format(time.DateOnly), end.Format(time.DateOnly), width)
	if e != nil {
		return nil, e
	}
	flows := make(map[string]Point, len(rows))
	for _, r := range rows {
		flows[r.Label] = r
	}
	out := make([]Point, len(keys))
	for i, key := range keys {
		f := flows[key]
		f.Label = key
		f.BalanceCents, e = difference(f.IncomeCents, f.ExpenseCents)
		if e != nil {
			return nil, e
		}
		out[i] = f
	}
	return out, nil
}
