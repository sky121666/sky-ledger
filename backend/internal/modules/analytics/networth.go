package analytics

import (
	"math"
	"time"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/money"
)

type NetWorthPoint struct {
	Label            string `json:"label"`
	AssetsCents      int64  `json:"assets_cents"`
	LiabilitiesCents int64  `json:"liabilities_cents"`
	NetAssetsCents   int64  `json:"net_assets_cents"`
}

type NetWorthHistoryResult struct {
	Period        string          `json:"period"`
	Value         string          `json:"value"`
	StartNetCents int64           `json:"start_net_cents"`
	EndNetCents   int64           `json:"end_net_cents"`
	ChangeCents   int64           `json:"change_cents"`
	Items         []NetWorthPoint `json:"items"`
}

type movement struct {
	Label string `db:"label"`
	Debt  bool   `db:"debt"`
	Delta int64  `db:"delta"`
}

// Include each initial balance exactly once, even for accounts without logs.
const openingSQL = `select debt, coalesce(sum(amount),0) delta from (
 select a.type in ('credit','loan') debt, a.initial_balance_cents amount
 from accounts a where a.is_archived=0
 union all
 select a.type in ('credit','loan'), l.delta_cents
 from account_logs l join accounts a on a.id=l.account_id
 where a.is_archived=0 and l.occurred_on < ?
) opening group by debt`

const movementsSQL = `select substr(l.occurred_on,1,?) label,
 a.type in ('credit','loan') debt, sum(l.delta_cents) delta
 from account_logs l join accounts a on a.id=l.account_id
 where a.is_archived=0 and l.occurred_on between ? and ?
 group by 1,2 order by 1`

func difference(a, b int64) (int64, error) {
	if b == math.MinInt64 {
		v, e := money.Add(a, math.MaxInt64)
		if e != nil {
			return 0, e
		}
		return money.Add(v, 1)
	}
	return money.Add(a, -b)
}

func (point *NetWorthPoint) apply(m movement) error {
	dest := &point.AssetsCents
	if m.Debt {
		dest = &point.LiabilitiesCents
	}
	v, e := money.Add(*dest, m.Delta)
	if e == nil {
		*dest = v
	}
	return e
}

func NetWorthHistory(q db.Query, p period) (NetWorthHistoryResult, error) {
	h := NetWorthHistoryResult{Period: p.kind, Value: p.value}
	start := p.start.Format(time.DateOnly)
	opening, e := db.Select[movement](q, openingSQL, start)
	if e != nil {
		return h, e
	}
	var point NetWorthPoint
	for _, m := range opening {
		if e = point.apply(m); e != nil {
			return h, e
		}
	}
	h.StartNetCents, e = difference(point.AssetsCents, point.LiabilitiesCents)
	if e != nil {
		return h, e
	}
	layout, months, days := time.DateOnly, 0, 1
	end := p.start.AddDate(0, 1, -1)
	if p.kind == "year" {
		layout, months, days = "2006-01", 1, 0
		end = p.start.AddDate(1, 0, -1)
	}
	changes, e := db.Select[movement](q, movementsSQL, len(layout), start, end.Format(time.DateOnly))
	if e != nil {
		return h, e
	}
	for date := p.start; !date.After(end); date = date.AddDate(0, months, days) {
		point.Label = date.Format(layout)
		for len(changes) > 0 && changes[0].Label == point.Label {
			if e = point.apply(changes[0]); e != nil {
				return h, e
			}
			changes = changes[1:]
		}
		point.NetAssetsCents, e = difference(point.AssetsCents, point.LiabilitiesCents)
		if e != nil {
			return h, e
		}
		h.Items = append(h.Items, point)
	}
	h.EndNetCents = point.NetAssetsCents
	h.ChangeCents, e = difference(h.EndNetCents, h.StartNetCents)
	return h, e
}
