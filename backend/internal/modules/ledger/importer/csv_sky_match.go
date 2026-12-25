package importer

import (
	"fmt"
	"maps"
	"slices"
	"strconv"
	"strings"
	"time"

	"sky-ledger/internal/modules/ledger/model"
	"sky-ledger/internal/platform/httpx"
)

// Import revisions are random per store and rotate on restore. Export only a
// per-transaction digest, never the revision, book ID or client key.
func skyOrigin(bookID, revision string, tx Transaction) string {
	return digest([]any{"sky-csv-v1", bookID, revision, tx.ID, tx.CreatedAt})
}

func normalizeCSVText(v string) string { return strings.ReplaceAll(v, "\r\n", "\n") }

// Compare precisely the fields carried by the CSV. encoding/csv normalizes
// CRLF while reading quoted fields. Tags are a JSON cell, including their order.
func skyContent(in Input) string {
	if in.Tags == nil {
		in.Tags = Tags{}
	}
	return digest([]any{
		in.Type, in.OccurredOn, in.AmountCents, in.AccountID, in.ToAccountID, in.CategoryID,
		normalizeCSVText(in.Remark), in.Tags, normalizeCSVText(in.ExternalSource), normalizeCSVText(in.ExternalRef),
		in.ExcludeFromStats, in.RefundOfID,
	})
}

type skyCandidate struct {
	tx                          Transaction
	content                     string
	sourceParent, sourceContent string
	linked, verified, claimed   bool
}

type skyParent struct {
	id      int64
	lineNo  int
	pending bool
}

type skyMatcher struct {
	byID      map[string]*skyCandidate
	byOrigin  map[string][]*skyCandidate
	byContent map[string][]*skyCandidate
	forced    map[string]bool
	parents   map[string]skyParent
	created   map[int64]bool
}

// Snapshot before the first insert. Two independent identical rows in a fresh
// export must both be imported. Reserve origin matches before weaker matches.
func (p *importPlan) newSkyMatcher(c *httpx.C, rows []parsedCSVRow) (*skyMatcher, error) {
	m := &skyMatcher{
		byID: map[string]*skyCandidate{}, byOrigin: map[string][]*skyCandidate{}, byContent: map[string][]*skyCandidate{},
		forced: keySet(p.req.ForceRowKeys), parents: map[string]skyParent{}, created: map[int64]bool{},
	}
	receipts, err := skyReceipts(c.Q, rows)
	if err != nil {
		return nil, err
	}
	txs, err := skyTransactions(c.Q, rows, receipts)
	if err != nil {
		return nil, err
	}
	// Reserve every direct local ID first. A full export may contain both
	// an original expense and the edited copy kept during an earlier import.
	reserved := map[int64]bool{}
	for _, row := range rows {
		if row.origin == "" || row.txID == "" {
			continue
		}
		id, _ := strconv.ParseInt(row.txID, 10, 64)
		tx, ok := txs[id]
		if !ok || strconv.FormatInt(id, 10) != row.txID || row.origin != skyOrigin(c.BookID, p.revision, tx) {
			continue
		}
		local := &skyCandidate{tx: tx, content: skyContent(tx.Input), linked: true, verified: true}
		if tx.RefundOfID != nil {
			local.sourceParent = strconv.FormatInt(*tx.RefundOfID, 10)
		}
		m.byOrigin[row.txID] = []*skyCandidate{local}
		reserved[id] = true
	}
	for _, row := range rows {
		line := &p.lines[row.lineNo-2]
		line.skyKey, line.skySourceParent = row.skyKey(), row.refundOfTxID
		for _, receipt := range receipts[line.skyKey] {
			tx, ok := txs[receipt.ID]
			// A deleted or undone target cannot suppress a later import.
			if !ok || tx.CreatedAt != receipt.CreatedAt {
				continue
			}
			line.skyPrevious = append(line.skyPrevious, receipt)
			if reserved[tx.ID] {
				continue
			}
			m.byOrigin[row.txID] = append(m.byOrigin[row.txID], &skyCandidate{
				tx: tx, content: skyContent(tx.Input), linked: true, verified: receipt.Fingerprint == fingerprint(tx),
				sourceParent: receipt.SourceParent, sourceContent: receipt.SourceContent,
			})
			reserved[tx.ID] = true
		}
	}
	for id := range reserved {
		delete(txs, id)
	}
	for _, id := range slices.Sorted(maps.Keys(txs)) {
		tx := txs[id]
		candidate := &skyCandidate{tx: tx, content: skyContent(tx.Input)}
		m.byID[strconv.FormatInt(id, 10)] = candidate
		m.byContent[candidate.content] = append(m.byContent[candidate.content], candidate)
	}
	return m, nil
}

func (m *skyMatcher) match(row parsedCSVRow, in Input) (*skyCandidate, bool) {
	if row.txID == "" || in.AmountCents <= 0 || in.AccountID <= 0 {
		return nil, false
	}
	if _, err := httpx.Date(in.OccurredOn, time.DateOnly); err != nil {
		return nil, false
	}
	key := skyContent(in)
	if previous := m.byOrigin[row.txID]; len(previous) > 0 {
		fallback := previous[0]
		for _, candidate := range previous {
			if candidate.sourceParent != "" && candidate.sourceParent != row.refundOfTxID {
				continue
			}
			if candidate.content == key || candidate.sourceContent == key {
				if candidate.verified {
					return candidate, true
				}
				fallback = candidate
			}
		}
		return fallback, false
	}
	sameID := m.byID[row.txID]
	// The external order path also understands aliases and omitted fields.
	if strings.TrimSpace(in.ExternalRef) != "" {
		return nil, false
	}
	if sameID != nil && !sameID.claimed && sameID.content == key {
		return sameID, false
	}
	list := m.byContent[key]
	for len(list) > 0 && list[0].claimed {
		list = list[1:]
	}
	m.byContent[key] = list
	if len(list) > 0 {
		return list[0], false
	}
	return nil, false
}

func (p *importPlan) skyConflict(r *ImportBatchLine, match *skyCandidate, in Input, force bool) {
	tx := match.tx
	reason := "交易内容相同，无法确认来源"
	if match.linked {
		reason = skyChanges(tx.Input, in)
	}
	r.prior.LiveID, r.prior.UpdatedAt = tx.ID, tx.UpdatedAt
	p.out.Conflicts = append(p.out.Conflicts, BillConflict{
		RowKey: r.RowKey, OccurredOn: r.OccurredOn, Type: r.Type, AmountCents: r.AmountCents,
		Remark: r.Remark, AccountName: r.AccountName, ExistingID: tx.ID, ExistingRemark: tx.Remark,
		ExistingAccountName: tx.AccountName, Score: 98, Reason: reason,
	})
	match.claimed = true
	if force {
		r.Reason = "已选择保留"
		return
	}
	r.Status, r.Reason, r.SkyMatchID = "duplicate", fmt.Sprintf("与流水 #%d 疑似重复，%s", tx.ID, reason), tx.ID
}

func skyChanges(old, in Input) string {
	var names []string
	for _, field := range []struct {
		name string
		diff bool
	}{
		{"日期", old.OccurredOn != in.OccurredOn}, {"类型", old.Type != in.Type},
		{"金额", old.AmountCents != in.AmountCents}, {"账户", old.AccountID != in.AccountID},
		{"转入账户", !model.PtrIntEqual(old.ToAccountID, in.ToAccountID)}, {"分类", !model.PtrIntEqual(old.CategoryID, in.CategoryID)},
		{"备注", normalizeCSVText(old.Remark) != normalizeCSVText(in.Remark)}, {"标签", !slices.Equal(old.Tags, in.Tags)},
		{"外部订单", normalizeCSVText(old.ExternalSource) != normalizeCSVText(in.ExternalSource) || normalizeCSVText(old.ExternalRef) != normalizeCSVText(in.ExternalRef)},
		{"统计选项", old.ExcludeFromStats != in.ExcludeFromStats}, {"退款关联", !model.PtrIntEqual(old.RefundOfID, in.RefundOfID)},
	} {
		if field.diff {
			names = append(names, field.name)
		}
	}
	if len(names) == 0 {
		return "导入后的流水版本已变化"
	}
	return "同一来源的" + strings.Join(names, "、") + "已变化"
}
