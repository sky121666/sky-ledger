package ledger

import (
	"maps"
	"slices"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"

	"github.com/gin-gonic/gin"
)

type deleteRefundRequest struct {
	Action          string           `json:"action"`
	BaseUpdatedAt   string           `json:"base_updated_at"`
	RefundVersions  map[int64]string `json:"refund_versions"`
	TargetID        *int64           `json:"target_id"`
	TargetUpdatedAt string           `json:"target_updated_at"`
}

type deletePreview struct {
	Transaction Transaction   `json:"transaction"`
	Refunds     []Transaction `json:"refunds"`
}

func loadDeletePreview(c *httpx.C) (deletePreview, error) {
	orig, err := get(c.Q, c.ID)
	if err != nil {
		return deletePreview{}, err
	}
	refunds, err := db.Select[Transaction](c.Q, Select+"where t.refund_of_id=?"+Order, c.ID)
	return deletePreview{orig, refunds}, err
}

func previewDelete(c *httpx.C) (any, error) {
	return loadDeletePreview(c)
}

func deleteWithRefunds(c *httpx.C) (any, error) {
	req, err := httpx.Bind[deleteRefundRequest](c)
	if err != nil {
		return nil, err
	}
	if len(req.RefundVersions) == 0 || !httpx.In(req.Action, "delete relink keep_income") {
		return nil, errs.BadRequest("请先预览并选择退款或报销的处理方式")
	}
	versions := maps.Clone(req.RefundVersions)
	versions[c.ID] = req.BaseUpdatedAt
	if req.Action == "relink" {
		if req.TargetID == nil || *req.TargetID <= 0 || *req.TargetID == c.ID {
			return nil, errs.BadRequest("请选择另一笔支出")
		}
		versions[*req.TargetID] = req.TargetUpdatedAt
	} else if req.TargetID != nil || req.TargetUpdatedAt != "" {
		return nil, errs.Invalid()
	}

	// Lock the original, every previewed refund and the destination together.
	// Re-read the full set after locking: creating a refund locks its parent
	// but need not bump the parent's updated_at.
	_, conflicts, err := lockVersions(c.Q, slices.Collect(maps.Keys(versions)), versions)
	if err != nil {
		return nil, err
	}
	changed := errs.Conflict("交易或关联退款已变化，请刷新后重新确认")
	if len(conflicts) > 0 {
		return nil, changed
	}
	preview, err := loadDeletePreview(c)
	if err != nil {
		return nil, err
	}
	orig, refunds := preview.Transaction, preview.Refunds
	if orig.Type != "expense" || len(refunds) != len(req.RefundVersions) {
		return nil, changed
	}
	for _, refund := range refunds {
		if _, ok := req.RefundVersions[refund.ID]; !ok {
			return nil, changed
		}
	}
	var deletions []Transaction
	if req.Action == "delete" {
		deletions = refunds
	} else {
		if req.TargetID != nil {
			// Check aggregate room, including excluded refunds, without
			// adding the two amounts and risking an int64 overflow.
			input := Input{Type: "income", RefundOfID: req.TargetID, AmountCents: orig.RefundedCents}
			if err = validateRefundInput(c.Q, 0, &input); err != nil {
				return nil, err
			}
		}
		for _, refund := range refunds {
			in := refund.Input
			in.RefundOfID = req.TargetID
			updated, err := persist(c, refund.ID, in, refund.SuspectOfID, refund.UpdatedAt)
			if err != nil {
				return nil, err
			}
			if _, err = c.Q.Exec("update account_logs set category_name=?,category_icon=? where transaction_id=?", updated.CategoryName, updated.CategoryIcon, updated.ID); err != nil {
				return nil, err
			}
		}
	}
	deletions = append(deletions, orig)
	if err = eraseLocked(c, deletions); err != nil {
		return nil, err
	}
	return gin.H{"deleted": len(deletions)}, nil
}
