package analytics

import (
	"slices"

	"sky-ledger/internal/modules/ledger"
	"sky-ledger/internal/platform/db"
)

type insightAlert struct {
	Kind           string        `json:"kind"`
	Transaction    insightDetail `json:"transaction"`
	ReferenceCents int64         `json:"reference_cents"`
	ReferenceID    int64         `json:"reference_id"`
}

type repeatKey struct {
	date    string
	account int64
	fixedKey
}

func (out *monthInsights) detect(q db.Query, rows []insightTxn, rules insightRules) error {
	ignored, err := db.Select[ledger.DuplicateIgnoreRule](q, "select account_id,amount_cents,remark from duplicate_ignore_rules where type='expense'")
	if err != nil {
		return err
	}
	muted := map[repeatKey]bool{}
	for _, r := range ignored {
		muted[repeatKey{"", r.AccountID, fixedKey{r.Remark, r.AmountCents}}] = true
	}
	history := []int64{}
	for _, row := range rows {
		if row.OccurredOn < out.Current.StartOn && row.Type == "expense" && row.RefundOfID == nil {
			history = append(history, row.AmountCents)
		}
	}
	out.SampleCount = len(history)
	var median int64
	if len(history) >= 5 {
		slices.Sort(history)
		a, b := history[(len(history)-1)/2], history[len(history)/2]
		median = a + (b-a)/2
	}
	repeats := map[repeatKey]int64{}
	latest := map[string]insightDetail{}
	// Input is newest first. Process oldest first for a prior charge as proof.
	for i := len(rows) - 1; i >= 0; i-- {
		r := rows[i]
		if r.Type != "expense" || r.RefundOfID != nil {
			continue
		}
		label := cleanLabel(r.Remark)
		prior := latest[label]
		if rules.byName[label] > 0 {
			latest[label] = r.insightDetail
		}
		if r.OccurredOn < out.Current.StartOn {
			continue
		}
		add := func(kind string, cents, id int64) {
			out.AlertCount++
			out.Alerts = append(out.Alerts, insightAlert{kind, r.insightDetail, cents, id})
		}
		key := fixedKey{label, r.AmountCents}
		group := repeatKey{r.OccurredOn, r.AccountID, key}
		account := r.AccountID
		if label != "" {
			account = 0
		}
		if id := repeats[group]; id != 0 && !muted[repeatKey{"", account, key}] {
			add("duplicate", r.AmountCents, id)
		}
		repeats[group] = r.ID
		if price := rules.byName[label]; price > 0 {
			if prior.ID != 0 && prior.OccurredOn < r.OccurredOn && r.AmountCents > prior.AmountCents {
				add("price_rise", prior.AmountCents, prior.ID)
			} else if prior.ID == 0 && r.AmountCents > price {
				add("price_rise", price, 0)
			}
		}
		if median > 0 && r.AmountCents/3 >= median {
			add("large", median, 0)
		}
	}
	slices.Reverse(out.Alerts)
	out.Alerts = out.Alerts[:min(50, len(out.Alerts))]
	return nil
}
