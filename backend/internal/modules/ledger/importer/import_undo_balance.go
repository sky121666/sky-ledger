package importer

import (
	"slices"

	"sky-ledger/internal/modules/accounts"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/money"
)

type undoBankState struct {
	ActiveReport int64
	Total        int64
	Released     int64
}

// Links are append-only and can be released once. Count both transitions so
// a link followed by a release cannot revive a previous undo confirmation.
func undoBankLinks(q db.Query, ids []int64) (map[int64]undoBankState, error) {
	if len(ids) == 0 {
		return nil, nil
	}
	// Match guardBankLink's lowest active report for each transaction in one
	// pass. Only include IDs in this batch, even when there are gaps.
	rows, err := q.Query(`select transaction_id,
		coalesce(min(case when released_at='' then report_id end),0),
		count(*), count(case when released_at<>'' then 1 end)
		from bank_links where transaction_id between ? and ? group by transaction_id`, ids[0], ids[len(ids)-1])
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	links := make(map[int64]undoBankState)
	for rows.Next() {
		var id int64
		var state undoBankState
		if err := rows.Scan(&id, &state.ActiveReport, &state.Total, &state.Released); err != nil {
			return nil, err
		}
		if _, ok := slices.BinarySearch(ids, id); ok {
			links[id] = state
		}
	}
	return links, rows.Err()
}

// Try the net effect first. A payment and the expenses it settled may be in
// different groups. When one group must stay, reconsider the remaining groups
// after each pass that made progress.
func reverseEligible(groups [][]int64, eligible map[int64]Transaction, balances map[int64]billAcc, blocked map[int64]string) []Transaction {
	var undo []Transaction
	accept := func(ids []int64) bool {
		if !canReverseGroup(ids, eligible, balances) {
			return false
		}
		for _, id := range ids {
			undo = append(undo, eligible[id])
		}
		return true
	}
	all := slices.Concat(groups...)
	slices.Sort(all)
	slices.Reverse(all)
	if accept(all) {
		return undo
	}
	for len(groups) > 0 {
		pending := groups[:0]
		for _, group := range groups {
			if !accept(group) {
				pending = append(pending, group)
			}
		}
		if len(pending) == len(groups) {
			break
		}
		groups = pending
	}
	for _, group := range groups {
		for _, id := range group {
			blocked[id] = "撤销会导致负债余额为负或金额超出范围"
		}
	}
	return undo
}

func canReverseGroup(ids []int64, txs map[int64]Transaction, balances map[int64]billAcc) bool {
	next := map[int64]billAcc{}
	apply := func(id, amount int64) bool {
		a, ok := next[id]
		if !ok {
			a = balances[id]
		}
		if accounts.Debt(a.Type) {
			amount = -amount
		}
		balance, err := money.Add(a.Balance, amount)
		if err != nil {
			return false
		}
		a.Balance = balance
		next[id] = a
		return true
	}
	for _, id := range ids {
		t := txs[id]
		n := t.AmountCents
		if t.Type == "income" {
			n = -n
		}
		if !apply(t.AccountID, n) || t.ToAccountID != nil && !apply(*t.ToAccountID, -n) {
			return false
		}
	}
	for _, a := range next {
		if accounts.Debt(a.Type) && a.Balance < 0 {
			return false
		}
	}
	for id, a := range next {
		balances[id] = a
	}
	return true
}
