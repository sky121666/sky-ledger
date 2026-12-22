package budgets

import (
	"encoding/json"
	"strings"
	"time"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/httpx"

	"github.com/gin-gonic/gin"
)

type charge struct {
	name   string
	amount int64
}

// A recurring rule can create real transactions, even after a pause is lifted.
// Keep both active and paused rules out of the suggestions.
func recurringExpenses(q db.Query) (map[charge]bool, error) {
	rows, err := q.Query("select body from recurring")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := map[charge]bool{}
	for rows.Next() {
		var raw string
		var b struct {
			Type    string `json:"type"`
			Remark  string `json:"remark"`
			Name    string `json:"name"`
			Amount  int64  `json:"amount_cents"`
			Enabled *bool  `json:"auto_enabled"`
		}
		if err := rows.Scan(&raw); err != nil {
			return nil, err
		}
		if json.Unmarshal([]byte(raw), &b) != nil || b.Type != "expense" {
			continue
		}
		for _, s := range []string{b.Name, b.Remark} {
			k := charge{strings.ToLower(strings.TrimSpace(s)), b.Amount}
			result[k] = result[k] || b.Enabled == nil || *b.Enabled
		}
	}
	return result, rows.Err()
}

type candidate struct {
	Name      string `json:"name"`
	Amount    int64  `json:"amount_cents"`
	Anchor    string `json:"anchor_on"`
	Last      string `json:"last_on"`
	Next      string `json:"next_on"`
	Frequency string `json:"frequency"`
}

// February/April can be the earlier of the two dates. Recover a later
// anchor day only when the earlier charge was clamped to that month's end.
func inferFrequency(day, last string) (string, string) {
	a, _ := time.Parse(time.DateOnly, day)
	b, _ := time.Parse(time.DateOnly, last)
	if a.AddDate(0, 0, 7).Equal(b) {
		return "weekly", day
	}
	delta := (b.Year()-a.Year())*12 + int(b.Month()-a.Month())
	if delta != 1 && delta != 12 {
		return "", ""
	}
	anchor := max(a.Day(), b.Day())
	for _, t := range []time.Time{a, b} {
		end := time.Date(t.Year(), t.Month()+1, 0, 0, 0, 0, 0, time.UTC)
		if t.Day() != min(anchor, end.Day()) {
			return "", ""
		}
	}
	if b.Day() > a.Day() {
		day = last
	}
	if delta == 12 {
		return "yearly", day
	}
	return "monthly", day
}

func candidates(c *httpx.C) (any, error) {
	rules, err := recurringExpenses(c.Q)
	if err != nil {
		return nil, err
	}
	subs, err := readSubscriptions(c.Q, 0)
	if err != nil {
		return nil, err
	}
	seen := map[string]bool{}
	for _, s := range subs {
		seen[s.NameKey] = true
	}
	rows, err := c.Q.Query(`select t.account_id,t.remark,t.amount_cents,t.occurred_on from transactions t
		where t.type='expense' and t.exclude_from_stats=0 and t.remark<>'' and t.suspect_of_id is null
		and t.occurred_on between ? and ?
		and not exists(select 1 from transactions r where r.refund_of_id=t.id)
		order by t.occurred_on desc,t.id desc limit 5000`, c.Now.AddDate(-2, 0, -1).Format(time.DateOnly), c.Today())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	type group struct {
		charge
		account int64
	}
	latest := map[group]string{}
	items := []candidate{}
	for len(items) < 30 && rows.Next() {
		var account, amount int64
		var name, day string
		if err := rows.Scan(&account, &name, &amount, &day); err != nil {
			return nil, err
		}
		name = strings.TrimSpace(name)
		key := charge{strings.ToLower(name), amount}
		if _, exists := rules[key]; seen[key.name] || exists || name == "" || !validText(name, 80) || amount > maxPlanCents || !validDay(day) {
			continue
		}
		k := group{key, account}
		last := latest[k]
		if last == "" {
			latest[k] = day
			continue
		}
		if last == day || last == "-" {
			continue
		}
		if freq, anchor := inferFrequency(day, last); freq != "" {
			// A charge already recorded today should not be suggested again today.
			t, _ := time.Parse(time.DateOnly, last)
			next := nextCharge(anchor, freq, max(c.Today(), t.AddDate(0, 0, 1).Format(time.DateOnly)))
			items = append(items, candidate{name, amount, anchor, last, next, freq})
			seen[key.name] = true
		}
		// Only the two most recent distinct charge days qualify. Older pairs
		// cannot override evidence that a recent payment broke the pattern.
		latest[k] = "-"
	}
	return gin.H{"items": items}, rows.Err()
}
