package splits

import (
	"cmp"
	"maps"
	"slices"

	"sky-ledger/internal/modules/ledger/model"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

type SplitItem struct {
	CategoryID  int64 `json:"category_id"`
	AmountCents int64 `json:"amount_cents"`
}

type splitVersion struct {
	BaseUpdatedAt  string           `json:"base_updated_at"`
	RefundVersions map[int64]string `json:"refund_versions"`
}

type splitDetail struct {
	Transaction    model.Transaction `json:"transaction"`
	Items          []SplitItem       `json:"items"`
	RefundVersions map[int64]string  `json:"refund_versions"`
}

func (h handler) loadSplits(q db.Query, id int64) (splitDetail, error) {
	var d splitDetail
	t, err := h.d.Get(q, id)
	if err != nil {
		return d, err
	}
	d.Transaction = t
	d.Items, err = db.Select[SplitItem](q, `select category_id,amount_cents from transaction_splits where transaction_id=? order by category_id`, id)
	if err != nil {
		return d, err
	}
	refs, err := db.Select[model.Transaction](q, "select id,updated_at from transactions where refund_of_id=?", id)
	if err != nil {
		return d, err
	}
	d.RefundVersions = make(map[int64]string, len(refs))
	for _, r := range refs {
		d.RefundVersions[r.ID] = r.UpdatedAt
	}
	return d, nil
}

func (h handler) lockSplits(q db.Query, id int64, version splitVersion) (splitDetail, error) {
	// Lock in transaction ID order, as in batch edits. A new refund takes the
	// parent's lock but need not bump its version, so re-read the full set.
	if db.IsPostgres(q) {
		_, err := db.Select[model.Transaction](q, `select id from transactions where id=? or refund_of_id=? order by id for update`, id, id)
		if err != nil {
			return splitDetail{}, err
		}
	}
	d, err := h.loadSplits(q, id)
	if err != nil && !model.MissingTransaction(err) {
		return d, err
	}
	if err != nil || version.BaseUpdatedAt == "" || version.BaseUpdatedAt != d.Transaction.UpdatedAt || version.RefundVersions == nil || !maps.Equal(d.RefundVersions, version.RefundVersions) {
		return d, errs.Conflict("交易或关联退款已变化，请刷新后重新核对")
	}
	if d.Transaction.Type == "transfer" || d.Transaction.RefundOfID != nil {
		return d, errs.BadRequest("只可拆分普通收支，退款或报销请拆分原支出")
	}
	return d, nil
}

func validateSplitItems(t model.Transaction, items []SplitItem) error {
	if len(items) < 2 || len(items) > 100 {
		return errs.BadRequest("请选择 2 至 100 个不同分类")
	}
	left := t.AmountCents
	for i, item := range items {
		if item.CategoryID <= 0 || (i > 0 && item.CategoryID <= items[i-1].CategoryID) {
			return errs.BadRequest("每个分类只能选择一次")
		}
		if item.AmountCents <= 0 || item.AmountCents > left {
			return errs.BadRequest("各项金额须大于零且总和等于原交易金额")
		}
		left -= item.AmountCents
	}
	if left != 0 {
		return errs.BadRequest("拆分合计须等于原交易金额")
	}
	return nil
}

// Save attaches categories to a transaction created by the caller in
// this same write transaction. Never replace a user's existing allocation.
func Save(c *httpx.C, deps Deps, transactionID int64, baseUpdatedAt string, items []SplitItem) (model.Transaction, error) {
	h := handler{d: deps}
	d, err := h.lockSplits(c.Q, transactionID, splitVersion{baseUpdatedAt, map[int64]string{}})
	if err != nil {
		return model.Transaction{}, err
	}
	next, err := h.replaceSplits(c, d, items, true)
	return next.Transaction, err
}

func (h handler) replaceSplits(c *httpx.C, d splitDetail, items []SplitItem, createOnly bool) (splitDetail, error) {
	next := slices.Clone(items)
	slices.SortFunc(next, func(a, b SplitItem) int {
		return cmp.Compare(a.CategoryID, b.CategoryID)
	})
	if err := validateSplitItems(d.Transaction, next); err != nil {
		return splitDetail{}, err
	}
	if slices.Equal(d.Items, next) {
		return d, nil
	}
	if createOnly && len(d.Items) > 0 {
		return splitDetail{}, errs.Conflict("交易已有其他拆分，请到分类拆分中核对")
	}
	return h.writeSplits(c, d, next)
}

func (h handler) writeSplits(c *httpx.C, d splitDetail, next []SplitItem) (splitDetail, error) {
	t := d.Transaction
	if _, err := c.Q.Exec("delete from transaction_splits where transaction_id=?", t.ID); err != nil {
		return splitDetail{}, err
	}
	for _, item := range next {
		result, err := c.Q.Exec(`insert into transaction_splits(transaction_id,category_id,amount_cents)
			select ?,id,? from categories where id=? and type=?`, t.ID, item.AmountCents, item.CategoryID, t.Type)
		if err != nil {
			return splitDetail{}, err
		}
		if n, err := result.RowsAffected(); err != nil {
			return splitDetail{}, err
		} else if n != 1 {
			return splitDetail{}, errs.BadRequest("请选择与原交易收支类型一致的有效分类")
		}
	}
	updated, err := h.d.Touch(c, t)
	if err != nil {
		return splitDetail{}, err
	}
	d.Transaction = updated
	d.Items = next
	return d, splitAlerts(c, updated, next)
}

func Guard(c *httpx.C, old model.Transaction, next *model.Input) error {
	if next != nil && next.Type == old.Type && next.AmountCents == old.AmountCents &&
		model.PtrIntEqual(old.CategoryID, next.CategoryID) && model.PtrIntEqual(old.RefundOfID, next.RefundOfID) {
		return nil
	}
	var used bool
	if err := c.Q.QueryRow("select exists(select 1 from transaction_splits where transaction_id=?)", old.ID).Scan(&used); err != nil {
		return err
	}
	if used {
		return errs.Conflict("交易已拆分，请先取消拆分，再删除或修改金额、类型、原分类或退款关联")
	}
	return nil
}
