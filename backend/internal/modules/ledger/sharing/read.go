package sharing

import (
	"strings"

	"sky-ledger/internal/modules/ledger/model"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

func readShare(q db.Query, tx model.Transaction) (shareDetail, error) {
	state := shareDetail{Transaction: tx, OtherRefunded: tx.RefundedCents}
	if tx.Type != "expense" || tx.RefundOfID != nil {
		return state, errs.BadRequest("请选择一笔普通支出")
	}
	if tx.RefundedCents < 0 || tx.RefundedCents > tx.AmountCents {
		return state, errs.Invalid()
	}
	state.Basis = tx.AmountCents - tx.RefundedCents
	state.Self = state.Basis
	plans, err := db.Select[shareRow](q, "select * from share_plans where transaction_id=?", tx.ID)
	if err != nil || len(plans) == 0 {
		return state, err
	}
	r := plans[0]
	if r.Basis > tx.AmountCents {
		return state, errs.Invalid()
	}
	receipts, err := db.Select[shareReceipt](q, `select r.refund_id,r.name,t.amount_cents,t.account_id,a.name account_name,t.occurred_on,t.client_key
		from share_receipts r join transactions t on t.id=r.refund_id join accounts a on a.id=t.account_id
		where r.plan_id=? order by t.occurred_on desc,r.id desc`, r.ID)
	if err != nil {
		return state, err
	}
	p, err := r.progress(receipts)
	if err != nil {
		return state, err
	}
	if p.Received > tx.RefundedCents || p.Remaining > state.Basis {
		return state, errs.Invalid()
	}
	state.Plan = p
	state.OtherRefunded -= p.Received
	state.Basis += p.Received
	state.Self = state.Basis - p.Expected
	return state, nil
}

func (h handler) getShare(c *httpx.C) (any, error) {
	tx, err := h.d.Get(c.Q, c.ID)
	if err != nil {
		return nil, err
	}
	return readShare(c.Q, tx)
}

type shareSummary struct {
	TransactionID int64  `json:"transaction_id"`
	Remark        string `json:"remark"`
	CategoryName  string `json:"category_name"`
	OccurredOn    string `json:"occurred_on"`
	AccountName   string `json:"account_name"`
	shareTotals
}

func (h handler) listShares(c *httpx.C) (any, error) {
	page, err := c.Page(20)
	if err != nil {
		return nil, err
	}
	const base = ` from share_plans p join transactions t on t.id=p.transaction_id
		join accounts a on a.id=t.account_id left join categories k on k.id=t.category_id
		left join (select r.plan_id,sum(f.amount_cents) received from share_receipts r
			join transactions f on f.id=r.refund_id group by r.plan_id) s on s.plan_id=p.id`
	clause := ""
	switch c.DefaultQuery("status", "all") {
	case "open":
		clause = " where p.expected_cents>coalesce(s.received,0)"
	case "settled":
		clause = " where p.expected_cents=coalesce(s.received,0)"
	case "all":
	default:
		return nil, errs.Invalid()
	}
	if err = c.Q.QueryRow("select count(*)" + base + clause).Scan(&page.Total); err != nil {
		return nil, err
	}
	items, err := db.Select[shareSummary](c.Q, `select p.transaction_id,t.remark,coalesce(k.name,'') category_name,t.occurred_on,
		a.name account_name,p.mode,p.expected_cents,coalesce(s.received,0) received_cents,
		p.expected_cents-coalesce(s.received,0) remaining_cents`+base+clause+h.d.Order+"limit ? offset ?", page.Size, page.Offset())
	return struct {
		httpx.Page
		Items []shareSummary `json:"items"`
	}{page, items}, err
}

// ValidateBackup runs after transactions and all extension tables were restored.
func ValidateBackup(q db.Query, get func(db.Query, int64) (model.Transaction, error)) error {
	var mismatch bool
	err := q.QueryRow(`select exists(select 1 from share_receipts r
		join share_plans p on p.id=r.plan_id join transactions t on t.id=p.transaction_id
		join transactions f on f.id=r.refund_id
		where f.type<>'income' or f.refund_of_id is null or f.refund_of_id<>t.id
		or f.exclude_from_stats<>t.exclude_from_stats or f.category_id is not null)`).Scan(&mismatch)
	if err != nil {
		return err
	}
	if mismatch {
		return errs.Invalid()
	}
	plans, err := db.Select[shareRow](q, "select transaction_id from share_plans")
	if err != nil {
		return err
	}
	for _, p := range plans {
		tx, e := get(q, p.TransactionID)
		if e != nil {
			return e
		}
		state, e := readShare(q, tx)
		if e != nil || state.Plan == nil {
			return errs.Invalid()
		}
		for _, r := range state.Plan.Receipts {
			key, ok := strings.CutPrefix(r.ClientKey, sharePrefix)
			if !ok || !shareKey.MatchString(key) {
				return errs.Invalid()
			}
		}
	}
	return nil
}
