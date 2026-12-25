package sharing

import (
	"sky-ledger/internal/modules/ledger/model"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

func Guard(c *httpx.C, old model.Transaction, next *model.Input) error {
	var linked bool
	switch {
	case old.RefundOfID != nil:
		if e := c.Q.QueryRow("select exists(select 1 from share_receipts where refund_id=?)", old.ID).Scan(&linked); e != nil {
			return e
		}
		if linked {
			return errs.Conflict("该回款已入账，请在原支出的报销与分摊中撤销回款")
		}
	case old.Type == "expense":
		if next != nil && next.Type == old.Type && next.AmountCents == old.AmountCents && next.AccountID == old.AccountID &&
			next.OccurredOn == old.OccurredOn && next.ExcludeFromStats == old.ExcludeFromStats {
			return nil
		}
		if e := c.Q.QueryRow("select exists(select 1 from share_plans where transaction_id=?)", old.ID).Scan(&linked); e != nil {
			return e
		}
		if linked {
			return errs.Conflict("该支出已有报销或分摊计划，请先取消计划")
		}
	}
	return nil
}

// Standard refund creates, restores, edits and relinks already hold the
// destination expense lock. They may use only the payer's unreserved share.
// The marker is request-local and cannot be supplied by a transaction payload.
func CheckRoom(c *httpx.C, old *model.Transaction, next model.Transaction) error {
	if next.RefundOfID == nil {
		return nil
	}
	if old == nil && next.ClientKey != "" && c.Context != nil && c.GetString(postingShare) == next.ClientKey {
		return nil
	}
	var over bool
	e := c.Q.QueryRow(`select exists(select 1 from share_plans p join transactions t on t.id=p.transaction_id
		where p.transaction_id=? and t.amount_cents-p.expected_cents <
		(select coalesce(sum(f.amount_cents),0) from transactions f where f.refund_of_id=t.id
			and not exists(select 1 from share_receipts r where r.refund_id=f.id)))`, *next.RefundOfID).Scan(&over)
	if e != nil {
		return e
	}
	if over {
		return errs.Conflict("该退款会占用计划中的待收金额，请先调整报销或分摊计划")
	}
	return nil
}
