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
	Name      string `json:"name"`
	Frequency string `json:"frequency"`
	Next      string `json:"next_run_on"`
	Enabled   *bool  `json:"auto_enabled"`
}

type fixedKey struct {
	label string
	cents int64
}

type insightRules struct {
	byName   map[string]int64
	expenses map[fixedKey]bool
}

func cleanLabel(s string) string { return strings.ToLower(strings.TrimSpace(s)) }

func readInsightRules(q db.Query) (insightRules, error) {
	out := insightRules{expenses: map[fixedKey]bool{}, byName: map[string]int64{}}
	rules, err := db.Select[struct {
		Body string `json:"body"`
	}](q, "select body from recurring order by id")
	if err != nil {
		return out, err
	}
	for _, row := range rules {
		var r insightRule
		if json.Unmarshal([]byte(row.Body), &r) != nil || (r.Enabled != nil && !*r.Enabled) || r.AmountCents <= 0 || r.Next == "" {
			continue
		}
		if r.Frequency == "" {
			r.Frequency = "monthly"
		}
		if !httpx.In(r.Frequency, "daily weekly monthly") {
			continue
		}
		if _, err := httpx.Date(r.Next, time.DateOnly); err != nil {
			continue
		}
		if r.Type == "expense" {
			for _, s := range []string{r.Name, r.Remark} {
				if label := cleanLabel(s); label != "" {
					out.expenses[fixedKey{label, r.AmountCents}] = true
				}
			}
		}
	}
	subs, err := db.Select[insightRule](q, "select name,amount_cents from subscriptions where status='active' order by id")
	if err != nil {
		return out, err
	}
	for _, s := range subs {
		out.byName[cleanLabel(s.Name)] = s.AmountCents
	}
	return out, nil
}

func (rules insightRules) fixed(row insightTxn) bool {
	s := cleanLabel(row.OriginalRemark)
	return row.Type == "expense" && s != "" && (rules.byName[s] > 0 || rules.expenses[fixedKey{s, row.OriginalCents}])
}
