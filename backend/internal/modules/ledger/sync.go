package ledger

import (
	"database/sql"
	"encoding/json"
	"errors"
	"slices"
	"strings"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"

	"github.com/gin-gonic/gin"
)

type duplicateItem struct {
	Transaction Transaction `json:"transaction"`
	Original    Transaction `json:"original"`
	Reason      string      `json:"reason"`
}

type resolveDupRequest struct {
	Action string `json:"action"`
}

type syncRequest struct {
	Operations []syncOp `json:"operations"`
}

type syncOp struct {
	OpID          string `json:"op_id"`
	Action        string `json:"action"`
	TransactionID int64  `json:"transaction_id"`
	ClientKey     string `json:"client_key"`
	BaseUpdatedAt string `json:"base_updated_at"`
	Force         bool   `json:"force"`
	Payload       *Input `json:"payload"`
}

type syncOpResult struct {
	OpID        string       `json:"op_id"`
	Status      string       `json:"status"`
	Message     string       `json:"message,omitempty"`
	Transaction *Transaction `json:"transaction,omitempty"`
	ServerTx    *Transaction `json:"server_transaction,omitempty"`
}

func eraseWithBase(c *httpx.C, id int64, baseUpdatedAt string) error {
	if strings.TrimSpace(baseUpdatedAt) != "" {
		t, err := getForUpdate(c.Q, id)
		if err != nil {
			return err
		}
		if err = checkBaseVersion(baseUpdatedAt, t.UpdatedAt); err != nil {
			return err
		}
	}
	return erase(c, []int64{id})
}

func syncTransactions(c *httpx.C) (any, error) {
	req, err := httpx.Bind[syncRequest](c)
	if err != nil {
		return nil, err
	}
	if len(req.Operations) > 100 {
		return nil, errs.BadRequest("单次同步最多 100 条操作")
	}
	seen := make(map[string]struct{}, len(req.Operations))
	for _, op := range req.Operations {
		if k := strings.TrimSpace(op.OpID); k != "" {
			if _, dup := seen[k]; dup {
				return nil, errs.BadRequest("同步请求包含重复的操作 ID")
			}
			seen[k] = struct{}{}
		}
	}
	results := make([]syncOpResult, 0, len(req.Operations))
	for _, op := range req.Operations {
		if strings.TrimSpace(op.OpID) == "" {
			results = append(results, syncOpResult{OpID: op.OpID, Status: "error", Message: "缺少操作 ID"})
			continue
		}
		if _, err := c.Q.Exec("savepoint sync_op"); err != nil {
			return nil, err
		}
		res := runSyncOp(c, op)
		if res.Status == "error" || res.Status == "conflict" {
			_, _ = c.Q.Exec("rollback to sync_op")
		}
		_, _ = c.Q.Exec("release sync_op")
		if res.Status == "conflict" && op.TransactionID > 0 {
			if latest, err := get(c.Q, op.TransactionID); err == nil {
				res.ServerTx = &latest
			}
		}
		results = append(results, res)
	}
	return gin.H{"results": results}, nil
}

func runSyncOp(c *httpx.C, op syncOp) syncOpResult {
	switch op.Action {
	case "create":
		if op.Payload == nil {
			return syncOpResult{OpID: op.OpID, Status: "error", Message: "缺少交易内容"}
		}
		in := *op.Payload
		if strings.TrimSpace(in.ClientKey) == "" {
			in.ClientKey = op.ClientKey
		}
		tx, dup, err := CreateWithDedup(c, in, "")
		if err != nil {
			return mapSyncError(op.OpID, err)
		}
		status := "applied"
		if dup {
			status = "duplicate_ignored"
		}
		return syncOpResult{OpID: op.OpID, Status: status, Transaction: &tx}
	case "update":
		if op.TransactionID <= 0 || op.Payload == nil {
			return syncOpResult{OpID: op.OpID, Status: "error", Message: "缺少交易 ID 或内容"}
		}
		base := op.BaseUpdatedAt
		if base == "" && !op.Force {
			base = op.Payload.BaseUpdatedAt
		}
		if op.Force {
			base = ""
		}
		tx, err := writeWithBase(c, op.TransactionID, *op.Payload, base)
		if err != nil {
			var appErr *errs.AppError
			if errors.Is(err, sql.ErrNoRows) || (errors.As(err, &appErr) && appErr.Status == 404) {
				return syncOpResult{OpID: op.OpID, Status: "conflict", Message: "记录已被其他设备删除"}
			}
			return mapSyncError(op.OpID, err)
		}
		return syncOpResult{OpID: op.OpID, Status: "applied", Transaction: &tx}
	case "delete":
		if op.TransactionID <= 0 {
			return syncOpResult{OpID: op.OpID, Status: "error", Message: "缺少交易 ID"}
		}
		base := op.BaseUpdatedAt
		if op.Force {
			base = ""
		}
		err := eraseWithBase(c, op.TransactionID, base)
		if err != nil {
			var appErr *errs.AppError
			if errors.Is(err, sql.ErrNoRows) || (errors.As(err, &appErr) && appErr.Status == 404) {
				return syncOpResult{OpID: op.OpID, Status: "applied", Message: "记录已不存在"}
			}
			return mapSyncError(op.OpID, err)
		}
		return syncOpResult{OpID: op.OpID, Status: "applied"}
	default:
		return syncOpResult{OpID: op.OpID, Status: "error", Message: "未知同步操作类型"}
	}
}

func mapSyncError(opID string, err error) syncOpResult {
	var appErr *errs.AppError
	if errors.As(err, &appErr) {
		if appErr.Status == 409 {
			return syncOpResult{OpID: opID, Status: "conflict", Message: appErr.Message}
		}
		return syncOpResult{OpID: opID, Status: "error", Message: appErr.Message}
	}
	return syncOpResult{OpID: opID, Status: "error", Message: "数据冲突或参数无效"}
}

func duplicateReason(dup, orig Transaction) string {
	parts := []string{}
	if dup.OccurredOn == orig.OccurredOn {
		parts = append(parts, "同日")
	} else {
		parts = append(parts, "跨日±1天")
	}
	parts = append(parts, "同额")
	if dup.AccountID == orig.AccountID && ptrIntEqual(dup.ToAccountID, orig.ToAccountID) {
		parts = append(parts, "同账户")
	}
	if remarksRelated(dup.Remark, orig.Remark) {
		parts = append(parts, "备注相似")
	}
	return strings.Join(parts, " · ")
}

func listDuplicates(c *httpx.C) (any, error) {
	suspects, err := db.Select[Transaction](c.Q, Select+"where t.suspect_of_id is not null order by t.occurred_on desc,t.id desc")
	if err != nil {
		return nil, err
	}
	items := make([]duplicateItem, 0, len(suspects))
	for _, s := range suspects {
		if s.SuspectOfID == nil {
			continue
		}
		orig, err := get(c.Q, *s.SuspectOfID)
		if err != nil {
			var appErr *errs.AppError
			if errors.As(err, &appErr) && appErr.Status == 404 {
				continue
			}
			return nil, err
		}
		items = append(items, duplicateItem{Transaction: s, Original: orig, Reason: duplicateReason(s, orig)})
	}
	return gin.H{"items": items}, nil
}

func mergeRemarks(orig, dup string) string {
	a, b := strings.TrimSpace(orig), strings.TrimSpace(dup)
	if a == "" {
		return b
	}
	if b == "" || a == b || strings.Contains(a, b) {
		return orig
	}
	joined := a + " / " + b
	if r := []rune(joined); len(r) > 200 {
		return string(r[:200])
	}
	return joined
}

func resolveDuplicate(c *httpx.C) (any, error) {
	req, err := httpx.Bind[resolveDupRequest](c)
	if err != nil {
		return nil, err
	}
	if !httpx.In(req.Action, "merge keep") {
		return nil, errs.Invalid()
	}
	preview, err := get(c.Q, c.ID)
	if err != nil {
		return nil, err
	}
	if preview.SuspectOfID == nil || *preview.SuspectOfID == preview.ID {
		return nil, errs.BadRequest("该记录不是疑似重复项")
	}
	if req.Action == "keep" {
		dup, err := getForUpdate(c.Q, c.ID)
		if err != nil {
			return nil, err
		}
		if dup.SuspectOfID == nil {
			return nil, errs.BadRequest("该记录不是疑似重复项")
		}
		if _, err = c.Q.Exec("update transactions set suspect_of_id=null,updated_at=? where id=?", nextUpdatedAt(dup.UpdatedAt, c.Stamp()), dup.ID); err != nil {
			return nil, err
		}
		tx, err := get(c.Q, dup.ID)
		return gin.H{"ok": true, "transaction": tx}, err
	}
	origID := *preview.SuspectOfID
	// Lock both rows strictly in ascending ID order to prevent PostgreSQL deadlocks.
	firstID, secondID := origID, c.ID
	if secondID < firstID {
		firstID, secondID = secondID, firstID
	}
	if _, err = getForUpdate(c.Q, firstID); err != nil {
		return nil, err
	}
	if _, err = getForUpdate(c.Q, secondID); err != nil {
		return nil, err
	}
	dup, err := get(c.Q, c.ID)
	if err != nil {
		return nil, err
	}
	orig, err := get(c.Q, origID)
	if err != nil {
		return nil, err
	}
	if dup.SuspectOfID == nil || *dup.SuspectOfID != orig.ID {
		return nil, errs.Conflict("记录状态已变更，请刷新后重试")
	}
	mergedRemark := mergeRemarks(orig.Remark, dup.Remark)
	mergedExt := orig.ExternalRef
	if mergedExt == "" && dup.ExternalRef != "" {
		mergedExt = dup.ExternalRef
	}
	mergedTags := append([]string{}, orig.Tags...)
	for _, tag := range dup.Tags {
		if !slices.Contains(mergedTags, tag) {
			mergedTags = append(mergedTags, tag)
		}
	}
	if err = erase(c, []int64{dup.ID}); err != nil {
		return nil, err
	}
	rawTags, err := json.Marshal(mergedTags)
	if err != nil {
		return nil, err
	}
	if _, err = c.Q.Exec("update transactions set remark=?,tags=?,external_ref=?,updated_at=? where id=?", mergedRemark, string(rawTags), mergedExt, nextUpdatedAt(orig.UpdatedAt, c.Stamp()), orig.ID); err != nil {
		return nil, err
	}
	updated, err := get(c.Q, orig.ID)
	return gin.H{"ok": true, "transaction": updated}, err
}
