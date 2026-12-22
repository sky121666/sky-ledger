package ledger

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"slices"

	"sky-ledger/internal/modules/accounts"
	"sky-ledger/internal/platform/confirmation"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
	"sky-ledger/internal/platform/money"

	"github.com/gin-gonic/gin"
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

func (b *importBatch) undoCandidates(q db.Query, lock bool) ([]Transaction, map[int64]string, error) {
	blocked := map[int64]string{}
	originals := map[int64]ImportBatchLine{}
	var ids []int64
	for _, r := range b.lines {
		if r.Status != "imported" {
			continue
		}
		id := r.TransactionID
		if _, ok := originals[id]; ok || id <= 0 {
			return nil, nil, errs.Conflict("批次关联信息无效")
		}
		originals[id] = r
		ids = append(ids, id)
	}
	slices.Sort(ids)
	links, err := undoBankLinks(q, ids)
	if err != nil {
		return nil, nil, err
	}
	b.bankLinks = links
	read := get
	if lock {
		read = getForUpdate
	}
	eligible := map[int64]Transaction{}
	for _, id := range ids {
		if originals[id].Undone {
			blocked[id] = "已撤销"
			continue
		}
		tx, err := read(q, id)
		var app *errs.AppError
		if errors.Is(err, sql.ErrNoRows) || errors.As(err, &app) && app.Status == 404 {
			blocked[id] = "原流水已删除"
			continue
		}
		if err != nil {
			return nil, nil, err
		}
		if fingerprint(tx) != originals[id].Fingerprint {
			blocked[id] = "流水已修改"
			continue
		}
		if reason := bankLinkBlockReason(b.bankLinks[id].ActiveReport); reason != "" {
			blocked[id] = reason
			continue
		}
		eligible[id] = tx
	}
	if len(eligible) == 0 {
		return nil, blocked, nil
	}
	// Refuse to detach an external refund or suspected duplicate. Connected
	// transactions created together are assessed and reversed as a group.
	related, err := db.Select[Transaction](q, "select id,refund_of_id,suspect_of_id from transactions where refund_of_id is not null or suspect_of_id is not null")
	if err != nil {
		return nil, nil, err
	}
	neighbors := map[int64][]int64{}
	for _, t := range related {
		for _, ref := range []*int64{t.RefundOfID, t.SuspectOfID} {
			if ref == nil {
				continue
			}
			neighbors[t.ID] = append(neighbors[t.ID], *ref)
			neighbors[*ref] = append(neighbors[*ref], t.ID)
		}
	}
	accs, err := db.Select[billAcc](q, "select id,type,balance_cents from accounts")
	if err != nil {
		return nil, nil, err
	}
	balances := map[int64]billAcc{}
	for _, a := range accs {
		balances[a.ID] = a
	}
	seen := map[int64]bool{}
	var groups [][]int64
	// Children have higher IDs than the original transactions in the same import.
	for i := len(ids) - 1; i >= 0; i-- {
		id := ids[i]
		if seen[id] || blocked[id] != "" {
			continue
		}
		group := []int64{id}
		seen[id] = true
		reason := ""
		for j := 0; j < len(group); j++ {
			for _, other := range neighbors[group[j]] {
				if _, ok := eligible[other]; !ok {
					reason = "有关联的退款、报销或疑似重复流水"
					continue
				}
				if !seen[other] {
					seen[other] = true
					group = append(group, other)
				}
			}
		}
		slices.Sort(group)
		slices.Reverse(group)
		if reason == "" {
			groups = append(groups, group)
			continue
		}
		for _, id := range group {
			blocked[id] = reason
		}
	}
	return reverseEligible(groups, eligible, balances, blocked), blocked, nil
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

func (b *importBatch) undoToken(bookID string, txs []Transaction, blocked map[int64]string) string {
	// The same numeric batch ID can be reused after a backup replacement.
	version := confirmation.New(bookID, "import_undo")
	_ = json.NewEncoder(version).Encode([]any{b.revision, b.ID, b.Source, b.CreatedAt, b.Imported, b.Skipped, b.Duplicated, b.Undone, b.Details, txs, blocked, b.bankLinks})
	return version.Token()
}

func undoImport(c *httpx.C) (any, error) {
	stale := errs.Conflict("批次或可撤销记录已变化，请刷新明细后重新确认")
	if c.Request.ContentLength == 0 {
		return nil, stale
	}
	req, err := httpx.Bind[struct {
		Token string `json:"undo_token"`
	}](c)
	if err != nil {
		return nil, err
	}
	if req.Token == "" {
		return nil, stale
	}
	if err := lockImport(c.Q, false); err != nil {
		return nil, err
	}
	b, err := loadImport(c)
	if err != nil {
		return nil, err
	}
	txs, blocked, err := b.undoCandidates(c.Q, true)
	if err != nil {
		return nil, err
	}
	if b.undoToken(c.BookID, txs, blocked) != req.Token {
		return nil, stale
	}
	if err = eraseWithHistory(c, txs, "undo"); err != nil {
		return nil, err
	}
	failures := []string{}
	for i, r := range b.lines {
		if r.Status != "imported" {
			continue
		}
		if reason := blocked[r.TransactionID]; reason != "" {
			failures = append(failures, fmt.Sprintf("第 %d 行：%s", r.LineNo, reason))
		} else {
			b.lines[i].Undone = true
		}
	}
	if len(txs) > 0 {
		raw, err := json.Marshal(b.lines)
		if err != nil {
			return nil, err
		}
		if _, err = c.Q.Exec("update import_batches set undone=undone+?,details=? where id=?", len(txs), string(raw), b.ID); err != nil {
			return nil, err
		}
	}
	return gin.H{"undone": len(txs), "skipped": len(failures), "errors": failures}, nil
}
