package analytics

import (
	"encoding/json"
	"strings"
	"time"

	"sky-ledger/internal/modules/ledger"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/httpx"
)

type insightRule struct {
	ledger.Input
	ID        int64  `json:"id"`
	Name      string `json:"name"`
	Frequency string `json:"frequency"`
	Anchor    string `json:"anchor_on"`
	Day       int    `json:"anchor_day"`
	Next      string `json:"next_run_on"`
	Enabled   *bool  `json:"auto_enabled"`
}

type fixedKey struct {
	label string
	cents int64
}

type insightRules struct {
	recurring     []insightRule
	subscriptions []insightRule
	byName        map[string]int64
	expenses      map[fixedKey]bool
	merged        int
}

func cleanLabel(s string) string { return strings.ToLower(strings.TrimSpace(s)) }

func readInsightRules(q db.Query) (insightRules, error) {
	out := insightRules{expenses: map[fixedKey]bool{}, byName: map[string]int64{}}
	rules, err := db.Select[struct {
		ID   int64  `json:"id"`
		Body string `json:"body"`
	}](q, "select id,body from recurring order by id")
	if err != nil {
		return out, err
	}
	for _, row := range rules {
		var r insightRule
		if json.Unmarshal([]byte(row.Body), &r) != nil || (r.Enabled != nil && !*r.Enabled) || r.AmountCents <= 0 || r.Next == "" {
			continue
		}
		r.ID = row.ID
		if r.Frequency == "" {
			r.Frequency = "monthly"
		}
		if !httpx.In(r.Frequency, "daily weekly monthly") {
			continue
		}
		if _, err := httpx.Date(r.Next, time.DateOnly); err != nil {
			continue
		}
		out.recurring = append(out.recurring, r)
		if r.Type == "expense" {
			for _, s := range []string{r.Name, r.Remark} {
				if label := cleanLabel(s); label != "" {
					out.expenses[fixedKey{label, r.AmountCents}] = true
				}
			}
		}
	}
	subs, err := db.Select[insightRule](q, "select id,name,amount_cents,frequency,anchor_on from subscriptions where status='active' order by id")
	if err != nil {
		return out, err
	}
	for _, s := range subs {
		label := cleanLabel(s.Name)
		out.byName[label] = s.AmountCents
		if out.expenses[fixedKey{label, s.AmountCents}] {
			out.merged++
			continue
		}
		s.Next = s.Anchor
		s.Type = "expense"
		out.subscriptions = append(out.subscriptions, s)
	}
	return out, nil
}

func (rules insightRules) fixed(row insightTxn) bool {
	s := cleanLabel(row.OriginalRemark)
	return row.Type == "expense" && s != "" && (rules.byName[s] > 0 || rules.expenses[fixedKey{s, row.OriginalCents}])
}

// Test membership from the original anchor, including when a shorter month
// clamped the previous occurrence. A stale cursor does not require replay.
func (r insightRule) dueOn(date time.Time) bool {
	first, err := time.Parse(time.DateOnly, r.Next)
	if err != nil || date.Before(first) {
		return false
	}
	if date.Equal(first) {
		return true
	}
	switch r.Frequency {
	case "daily":
		return true
	case "weekly":
		return first.Weekday() == date.Weekday()
	case "yearly":
		if first.Month() != date.Month() {
			return false
		}
	case "monthly":
	default:
		return false
	}
	day := r.Day
	if day < 1 || day > 31 {
		day = first.Day()
	}
	last := date.AddDate(0, 1, -date.Day())
	return date.Day() == min(day, last.Day()) && (date.Year() != first.Year() || date.Month() != first.Month())
}
