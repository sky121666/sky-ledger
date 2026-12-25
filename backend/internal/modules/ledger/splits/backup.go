package splits

import (
	"sky-ledger/internal/modules/ledger/model"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
)

// ValidateBackup checks the restored rows without SUM(bigint) overflow
// on malformed archives. Read one transaction at a time, in category order.
func ValidateBackup(q db.Query) error {
	rows, err := q.Query(`select s.id,s.transaction_id,t.amount_cents,t.type,t.refund_of_id,s.category_id,k.type,s.amount_cents
		from transaction_splits s left join transactions t on t.id=s.transaction_id
		left join categories k on k.id=s.category_id order by s.transaction_id,s.category_id`)
	if err != nil {
		return err
	}
	defer rows.Close()
	var t model.Transaction
	var items []SplitItem
	for rows.Next() {
		var next model.Transaction
		var id int64
		var typ string
		var item SplitItem
		if err = rows.Scan(&id, &next.ID, &next.AmountCents, &next.Type, &next.RefundOfID, &item.CategoryID, &typ, &item.AmountCents); err != nil {
			return errs.Invalid()
		}
		if id <= 0 || next.ID <= 0 || next.RefundOfID != nil || next.Type != typ || (typ != "expense" && typ != "income") {
			return errs.Invalid()
		}
		if next.ID != t.ID {
			if len(items) > 0 && validateSplitItems(t, items) != nil {
				return errs.Invalid()
			}
			items = items[:0]
			t = next
		}
		if len(items) >= 100 {
			return errs.Invalid()
		}
		items = append(items, item)
	}
	if err = rows.Err(); err != nil {
		return err
	}
	if len(items) > 0 && validateSplitItems(t, items) != nil {
		return errs.Invalid()
	}
	return nil
}
