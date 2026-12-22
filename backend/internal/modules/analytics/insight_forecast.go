package analytics

import (
	"cmp"
	"slices"
	"time"

	"sky-ledger/internal/modules/ledger"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/httpx"
	"sky-ledger/internal/platform/installment"
	"sky-ledger/internal/platform/money"
)

type cashEvent struct {
	Source     string `json:"source"`
	Name       string `json:"name"`
	DueOn      string `json:"due_on"`
	DeltaCents int64  `json:"delta_cents"`
}

type cashForecast struct {
	Today          string      `json:"today"`
	EndOn          string      `json:"end_on"`
	OpeningCents   int64       `json:"opening_cents"`
	ScheduledCents int64       `json:"scheduled_cents"`
	VariableCents  int64       `json:"variable_cents"`
	ProjectedCents int64       `json:"projected_cents"`
	LowCents       int64       `json:"low_cents"`
	HighCents      int64       `json:"high_cents"`
	HistoryMonths  int         `json:"history_months"`
	DaysLeft       int         `json:"days_left"`
	MergedCount    int         `json:"merged_count"`
	PostedCount    int         `json:"posted_count"`
	Items          []cashEvent `json:"items"`
}

const liquidAccounts = "a.is_archived=0 and a.type in ('cash','bank','wallet')"

func forecastCash(c *httpx.C) (any, error) {
	today, _ := time.Parse(time.DateOnly, c.Today())
	first := today.AddDate(0, 0, 1-today.Day())
	end := first.AddDate(0, 1, -1)
	out := cashForecast{Today: c.Today(), EndOn: end.Format(time.DateOnly), DaysLeft: end.Day() - today.Day()}
	rules, err := readInsightRules(c.Q)
	if err != nil {
		return nil, err
	}
	out.MergedCount = rules.merged
	accounts, err := db.Select[struct {
		ID      int64 `json:"id"`
		Balance int64 `json:"balance_cents"`
	}](c.Q, "select id,balance_cents from accounts a where "+liquidAccounts)
	if err != nil {
		return nil, err
	}
	cash := map[int64]bool{}
	for _, a := range accounts {
		cash[a.ID] = true
		out.OpeningCents, err = money.Add(out.OpeningCents, a.Balance)
		if err != nil {
			return nil, err
		}
	}
	// Account balances already reflect future-dated entries. Back them out,
	// then replay just the remaining days' posted net movement once.
	future, err := db.Select[cashEvent](c.Q, `select l.occurred_on due_on,sum(l.delta_cents) delta_cents
		from account_logs l join accounts a on a.id=l.account_id where `+liquidAccounts+`
		and l.occurred_on>? group by l.occurred_on having sum(l.delta_cents)<>0 order by l.occurred_on`, out.Today)
	if err != nil {
		return nil, err
	}
	out.Items = []cashEvent{}
	for _, f := range future {
		out.OpeningCents, err = difference(out.OpeningCents, f.DeltaCents)
		if err != nil {
			return nil, err
		}
		if f.DueOn <= out.EndOn {
			f.Source, f.Name = "posted", "已记流水净额"
			out.Items = append(out.Items, f)
		}
	}
	if err = out.scheduled(c.Q, cash, rules, today, end); err != nil {
		return nil, err
	}
	if err = out.installments(c.Q); err != nil {
		return nil, err
	}
	slices.SortStableFunc(out.Items, func(a, b cashEvent) int { return cmp.Compare(a.DueOn, b.DueOn) })
	for _, item := range out.Items {
		out.ScheduledCents, err = money.Add(out.ScheduledCents, item.DeltaCents)
		if err != nil {
			return nil, err
		}
	}
	if err = out.estimate(c.Q, cash, rules, first); err != nil {
		return nil, err
	}
	return out, nil
}

func (out *cashForecast) scheduled(q db.Query, cash map[int64]bool, rules insightRules, from, to time.Time) error {
	rows, err := db.Select[ledger.Transaction](q, `select id,type,account_id,to_account_id,amount_cents,occurred_on,coalesce(remark,'') remark
		from transactions where occurred_on between ? and ? and refund_of_id is null order by id`, out.Today, out.EndOn)
	if err != nil {
		return err
	}
	posted := map[string][]ledger.Transaction{}
	for _, row := range rows {
		posted[row.OccurredOn] = append(posted[row.OccurredOn], row)
	}
	for day := from; !day.After(to); day = day.AddDate(0, 0, 1) {
		date := day.Format(time.DateOnly)
		add := func(r insightRule, source string, delta int64) {
			if delta == 0 || !r.dueOn(day) {
				return
			}
			for i, p := range posted[date] {
				if p.ID == 0 || p.Type != r.Type || p.AmountCents != r.AmountCents || (source == "recurring" && p.AccountID != r.AccountID) {
					continue
				}
				if r.Type == "transfer" && (p.ToAccountID == nil || *p.ToAccountID != *r.ToAccountID) {
					continue
				}
				label := cleanLabel(p.Remark)
				if label != cleanLabel(r.Name) && (source == "subscription" || label != cleanLabel(r.Remark)) {
					continue
				}
				posted[date][i].ID = 0
				out.PostedCount++
				return
			}
			name := r.Name
			if name == "" {
				name = r.Remark
			}
			if name == "" {
				name = "周期记账"
			}
			out.Items = append(out.Items, cashEvent{source, name, date, delta})
		}
		for _, r := range rules.recurring {
			var delta int64
			if cash[r.AccountID] {
				delta = -r.AmountCents
				if r.Type == "income" {
					delta = r.AmountCents
				}
			}
			if r.Type == "transfer" && r.ToAccountID != nil && cash[*r.ToAccountID] {
				delta += r.AmountCents
			}
			if r.Type != "transfer" || r.ToAccountID != nil {
				add(r, "recurring", delta)
			}
		}
		for _, r := range rules.subscriptions {
			add(r, "subscription", -r.AmountCents)
		}
	}
	return nil
}

func (out *cashForecast) installments(q db.Query) error {
	plans, err := db.Select[struct {
		installment.Schedule
		Name string `json:"name"`
	}](q, `select name,total_cents,remaining_cents,installment_cents,total_periods,paid_periods,due_day,next_due_date
		from plans where status='active' and remaining_cents>0 order by id`)
	if err != nil {
		return err
	}
	for _, p := range plans {
		s := p.Current()
		if s.NextDueDate != "" && s.NextDueDate <= out.EndOn && s.DueCents() > 0 {
			out.Items = append(out.Items, cashEvent{"installment", p.Name, s.NextDueDate, -s.DueCents()})
		}
	}
	return nil
}

// Three closed calendar months. Each observed month's non-fixed net expense
// is scaled to the days remaining. Min/max are scenarios, not probabilities.
func (out *cashForecast) estimate(q db.Query, cash map[int64]bool, rules insightRules, first time.Time) error {
	rows, err := insightTransactions(q, first.AddDate(0, -3, 0).Format(time.DateOnly), first.AddDate(0, 0, -1).Format(time.DateOnly))
	if err != nil {
		return err
	}
	byMonth := map[string]int64{}
	observed := map[string]bool{}
	for _, r := range rows {
		if !cash[r.AccountID] || r.Type != "expense" || rules.fixed(r) {
			continue
		}
		m := r.OccurredOn[:7]
		if r.RefundOfID == nil {
			observed[m] = true
		}
		byMonth[m], err = money.Add(byMonth[m], r.AmountCents)
		if err != nil {
			return err
		}
	}
	// A refund from an earlier purchase alone is not a spending sample.
	out.HistoryMonths = len(observed)
	var low, high, days, spent int64
	for m := range observed {
		v := byMonth[m]
		t, _ := time.Parse("2006-01", m)
		n := int64(t.AddDate(0, 1, -1).Day())
		v = max(0, v)
		value, err := money.Ratio(v, n, int64(out.DaysLeft))
		if err != nil {
			return err
		}
		if days == 0 || value < low {
			low = value
		}
		high = max(high, value)
		spent, err = money.Add(spent, v)
		if err != nil {
			return err
		}
		days += n
	}
	out.VariableCents, err = money.Ratio(spent, days, int64(out.DaysLeft))
	if err != nil {
		return err
	}
	base, err := money.Add(out.OpeningCents, out.ScheduledCents)
	if err != nil {
		return err
	}
	out.LowCents, err = difference(base, high)
	if err != nil {
		return err
	}
	out.HighCents, err = difference(base, low)
	if err != nil {
		return err
	}
	out.ProjectedCents, err = difference(base, out.VariableCents)
	return err
}
