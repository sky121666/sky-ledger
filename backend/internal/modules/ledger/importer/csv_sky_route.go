package importer

import (
	"database/sql"
	"errors"
	"fmt"

	"sky-ledger/internal/modules/ledger/model"
	"sky-ledger/internal/modules/ledger/rules"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

func (p *importPlan) routeSkyRow(c *httpx.C, m *skyMatcher, row parsedCSVRow) error {
	in := row.input
	line := &p.lines[row.lineNo-2]
	parent := m.parents[row.refundOfTxID]
	if row.refundOfTxID != "" {
		if in.Type != "income" {
			line.Status, line.Reason = "invalid", "退款关联无效"
			return nil
		}
		if parent.id == 0 {
			// A filtered export may contain a refund alone. Compare its source
			// parent before substituting the verified local parent ID.
			for _, candidate := range m.byOrigin[row.txID] {
				if !candidate.verified || candidate.tx.RefundOfID == nil || row.refundOfTxID != candidate.sourceParent {
					continue
				}
				in.RefundOfID = candidate.tx.RefundOfID
				if key := skyContent(in); candidate.content == key || candidate.sourceContent == key {
					line.existingSky(candidate.tx, "本账本的退款已入账")
					return nil
				}
			}
			line.Status, line.Reason = "invalid", "退款关联无效，请一并导入原支出"
			return nil
		}
		in.RefundOfID = &parent.id
	}

	match, exact := m.match(row, in)
	// Older exports lack a source receipt. Try the raw category first, then
	// the same automatic category the creation hook would actually save.
	if match == nil && row.txID != "" && in.CategoryID == nil && in.ExternalRef == "" {
		classified := in
		if err := rules.AssignCategory(c, &classified); err != nil {
			return err
		}
		if classified.CategoryID != nil {
			match, exact = m.match(row, classified)
			line.CategoryID, line.CategoryName = classified.CategoryID, categoryName(p.cats, classified.CategoryID)
		}
	}
	// An explicit external order still takes priority over an edited source
	// row. Unknown new order numbers cannot bypass source reconciliation.
	var tx Transaction
	if !exact && in.ExternalRef != "" && len(m.byOrigin[row.txID]) > 0 {
		prior, found, err := p.d.CheckDedup(c.Q, in, "")
		if err != nil {
			return line.rejectSky(err)
		}
		if found {
			tx = prior
			line.existingOrder(tx, m.created[tx.ID])
		}
	}
	switch {
	case tx.ID != 0:
		// Missing amount/date can bypass content matching but never authorize
		// a refund to follow a reassigned external order.
		if match == nil {
			match = m.byOrigin[row.txID][0]
		}
		if row.refundOfTxID == "" && tx.ID != match.tx.ID {
			return nil
		}
	case exact:
		tx = match.tx
		line.existingSky(tx, "本账本的导出流水已入账")
	case match != nil:
		force := m.forced[line.RowKey]
		p.skyConflict(line, match, in, force)
		if force {
			if !p.req.DryRun && p.req.PreviewToken == nil {
				return stalePreview()
			}
			in.ForceDuplicate = true
		} else {
			tx = match.tx
		}
	}
	if tx.ID == 0 {
		if parent.pending {
			line.Status, line.Reason = "invalid", fmt.Sprintf("请先选择保留第 %d 行原支出，避免误关联退款", parent.lineNo)
			return nil
		}
		var dup bool
		var err error
		tx, dup, err = p.d.CreateWithDedup(c, in, "")
		if err != nil {
			return line.rejectSky(err)
		}
		if dup {
			line.existingOrder(tx, m.created[tx.ID])
		} else {
			m.created[tx.ID] = true
			line.Status, line.created = "ready", tx
			line.AccountName, line.CategoryID, line.CategoryName = tx.AccountName, tx.CategoryID, tx.CategoryName
			if line.skyKey != "" && skyContent(in) != skyContent(tx.Input) {
				// Rules can fill a missing category. Remember the original input
				// only if it differed from the saved version.
				line.skySourceContent = skyContent(in)
			}
		}
	}
	if row.refundOfTxID == "" && row.txID != "" && tx.Type == "expense" {
		m.parents[row.txID] = skyParent{tx.ID, row.lineNo, line.Status == "duplicate"}
	}
	if parent.id != 0 {
		if !model.PtrIntEqual(tx.RefundOfID, in.RefundOfID) {
			if line.Status == "existing" {
				line.Status, line.Reason, line.TransactionID = "invalid", "已有外部订单的退款关联与文件不一致", 0
			}
			return nil
		}
		link := fmt.Sprintf("关联第 %d 行原支出", parent.lineNo)
		if !m.created[parent.id] && !parent.pending {
			link = fmt.Sprintf("关联已有支出 #%d", parent.id)
		}
		if line.Reason != "" {
			line.Reason += "，"
		}
		line.Reason += link
	}
	return nil
}

func (line *ImportBatchLine) existingSky(tx Transaction, reason string) {
	line.Status, line.Reason = "existing", reason
	line.TransactionID, line.prior.UpdatedAt = tx.ID, tx.UpdatedAt
	// Fill the date and cents omitted by some external-order CSVs.
	line.OccurredOn, line.AmountCents = tx.OccurredOn, tx.AmountCents
	line.AccountName, line.CategoryID, line.CategoryName = tx.AccountName, tx.CategoryID, tx.CategoryName
}

func (line *ImportBatchLine) existingOrder(tx Transaction, provisional bool) {
	line.existingSky(tx, "同一外部订单已入账")
	if provisional {
		// IDs and creation timestamps from a preview are provisional.
		line.TransactionID, line.prior.UpdatedAt = 0, ""
	}
}

func (line *ImportBatchLine) rejectSky(err error) error {
	var app *errs.AppError
	if !errors.As(err, &app) && !errors.Is(err, sql.ErrNoRows) && !model.IsUniqueViolation(err) {
		return err
	}
	line.Status, line.Reason = "invalid", "请检查交易、账户、分类和退款关联"
	return nil
}
