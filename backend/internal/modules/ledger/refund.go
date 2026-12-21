package ledger

import (
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
)

func validateRefundInput(q db.Query, editID int64, b *Input) error {
	if b.Type == "transfer" {
		b.RefundOfID = nil
		return nil
	}
	if b.RefundOfID == nil {
		return nil
	}
	if b.Type != "income" {
		return errs.BadRequest("退款/报销必须为入账类型")
	}
	refID := *b.RefundOfID
	if refID <= 0 || refID == editID {
		return errs.BadRequest("关联原支出无效")
	}
	orig, err := getForUpdate(q, refID)
	if err != nil {
		return errs.BadRequest("未找到关联的原支出记录")
	}
	if orig.Type != "expense" || orig.RefundOfID != nil {
		return errs.BadRequest("仅支持关联普通支出记录进行退款/报销")
	}
	var existing int64
	if err = q.QueryRow("select coalesce(sum(amount_cents),0) from transactions where refund_of_id=? and id<>?", refID, editID).Scan(&existing); err != nil {
		return err
	}
	if existing < 0 || existing > orig.AmountCents || b.AmountCents > orig.AmountCents-existing {
		return errs.BadRequest("退款/报销金额不能超过原支出剩余金额")
	}
	b.CategoryID = nil
	return nil
}

func validateOriginalExpenseEdit(q db.Query, old Transaction, b Input) error {
	if old.Type != "expense" {
		return nil
	}
	var refunded int64
	if err := q.QueryRow("select coalesce(sum(amount_cents),0) from transactions where refund_of_id=?", old.ID).Scan(&refunded); err != nil {
		return err
	}
	if refunded <= 0 {
		return nil
	}
	if b.Type != "expense" {
		return errs.BadRequest("已有退款记录的支出不能修改交易类型")
	}
	if b.AmountCents < refunded {
		return errs.BadRequest("金额不能小于已退款/报销金额")
	}
	return nil
}
