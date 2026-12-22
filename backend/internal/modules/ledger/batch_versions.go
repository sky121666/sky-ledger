package ledger

import (
	"database/sql"
	"errors"
	"slices"
	"strings"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"

	"github.com/gin-gonic/gin"
)

type batchConflict struct {
	ID      int64        `json:"id"`
	Message string       `json:"message"`
	Server  *Transaction `json:"server_transaction,omitempty"`
}

type versionedUpdate struct {
	batchUpdateRequest
	BaseVersions map[int64]string `json:"base_versions"`
}

type versionedDelete struct {
	batch
	BaseVersions map[int64]string `json:"base_versions"`
}

func lockBatch(q db.Query, ids []int64, versions map[int64]string) ([]Transaction, []batchConflict, error) {
	if len(ids) == 0 || len(ids) > 200 {
		return nil, nil, errs.BadRequest("单次批量操作请选择 1 至 200 笔交易")
	}
	if versions == nil {
		return nil, nil, errs.BadRequest("缺少交易版本，请刷新后重新选择")
	}
	return lockVersions(q, ids, versions)
}

func missingTransaction(err error) bool {
	var appErr *errs.AppError
	return errors.Is(err, sql.ErrNoRows) || (errors.As(err, &appErr) && appErr.Status == 404)
}

func selectionConflict(label, base, current string) string {
	if strings.TrimSpace(base) == "" || strings.TrimSpace(current) == "" {
		return "缺少" + label + "版本，请刷新后重新选择"
	}
	if checkBaseVersion(base, current) != nil {
		return label + "已修改，请核对后重新选择"
	}
	return ""
}

// Lock every requested row in the same order before making any changes.
// Missing versions must never opt out of optimistic concurrency checks.
func lockVersions(q db.Query, ids []int64, versions map[int64]string) ([]Transaction, []batchConflict, error) {
	slices.Sort(ids)
	txs := make([]Transaction, 0, len(ids))
	conflicts := []batchConflict{}
	for _, id := range slices.Compact(ids) {
		if id <= 0 {
			return nil, nil, errs.Invalid()
		}
		t, err := getForUpdate(q, id)
		if err != nil {
			if missingTransaction(err) {
				conflicts = append(conflicts, batchConflict{id, "记录已不存在", nil})
				continue
			}
			return nil, nil, err
		}
		if message := selectionConflict("交易", versions[id], t.UpdatedAt); message != "" {
			conflicts = append(conflicts, batchConflict{id, message, &t})
			continue
		}
		txs = append(txs, t)
	}
	return txs, conflicts, nil
}

func batchDelete(c *httpx.C) (any, error) {
	req, err := httpx.Bind[versionedDelete](c)
	if err != nil {
		return nil, err
	}
	selected := make(map[int64]bool, len(req.IDs))
	for _, id := range req.IDs {
		selected[id] = true
	}
	txs, conflicts, err := lockBatch(c.Q, req.IDs, req.BaseVersions)
	if err != nil {
		return nil, err
	}
	deletable := txs[:0]
	for _, t := range txs {
		if t.RefundedCents > 0 || (t.RefundOfID != nil && selected[*t.RefundOfID]) {
			conflicts = append(conflicts, batchConflict{t.ID, "请单独打开原支出，确认关联退款或报销的处理方式", &t})
			continue
		}
		deletable = append(deletable, t)
	}
	if err = eraseLocked(c, deletable); err != nil {
		return nil, err
	}
	return gin.H{"deleted": len(deletable), "conflicts": conflicts}, nil
}
