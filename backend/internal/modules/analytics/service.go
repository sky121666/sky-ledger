package analytics

import (
	"time"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
	"sky-ledger/internal/platform/money"
)

func Summarize(q db.Query, v string) (Summary, error) {
	t, e := totals(q, v)
	if e != nil {
		return Summary{}, e
	}
	b := t.IncomeCents - t.ExpenseCents
	s, e := money.Ratio(b, t.IncomeCents, 10000)
	return Summary{t, b, s}, e
}

func Categories(q db.Query, v, typ string) (Breakdown, error) {
	var b Breakdown
	if !httpx.In(typ, "expense income") {
		return b, errs.Invalid()
	}
	rows, e := categories(q, v, typ)
	if e != nil {
		return b, e
	}
	var posTotal int64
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
	layout := "2006-01-02"
	months, days := 0, 1
	if monthly {
		layout = "2006-01"
		months, days = 1, 0
	}
	end := start.AddDate(0, months*count, days*count-1)
	rows, e := grouped(q, start.Format(time.DateOnly), end.Format(time.DateOnly), len(layout))
	if e != nil {
		return nil, e
	}
	flows := make(map[string]Point, len(rows))
	for _, r := range rows {
		flows[r.Label] = r
	}
	out := make([]Point, count)
	for i := range out {
		s := start.AddDate(0, i*months, i*days).Format(layout)
		f := flows[s]
		f.Label = s
		f.BalanceCents = f.IncomeCents - f.ExpenseCents
		out[i] = f
	}
	return out, nil
}
