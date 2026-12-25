package sync

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"errors"
	"strings"

	"sky-ledger/internal/modules/accounts"
	"sky-ledger/internal/modules/budgets"
	"sky-ledger/internal/modules/catalog"
	"sky-ledger/internal/modules/ledger"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

func applyPushOp(c *httpx.C, op PushOp) PushOpResult {
	clientKey, err := ledger.ValidateSyncKey(op.ClientKey)
	if err != nil {
		return mapOpError(op, err)
	}
	op.ClientKey = clientKey
	if op.Op != "upsert" && op.Op != "delete" {
		return PushOpResult{OpID: op.OpID, EntityType: op.EntityType, Status: "error", Message: "未知同步操作类型"}
	}
	switch op.EntityType {
	case "accounts":
		return applyAccountOp(c, op)
	case "categories", "tags":
		return applyCatalogOp(c, op)
	case "budgets":
		return applyBudgetOp(c, op)
	case "transactions":
		return applyTransactionOp(c, op)
	case "recurring_rules", "templates":
		return applyLibraryOp(c, op)
	case "category_rules":
		return applyCategoryRuleOp(c, op)
	case "savings_goals":
		return applySavingsGoalOp(c, op)
	case "liabilities":
		return applyLiabilityPlanOp(c, op)
	case "lendings":
		return applyLendingOp(c, op)
	case "card_settings":
		return applyCardSettingsOp(c, op)
	case "inventory_items":
		return applyInventoryItemOp(c, op)
	case "share_plans":
		return applySharePlanOp(c, op)
	default:
		return PushOpResult{OpID: op.OpID, EntityType: op.EntityType, Status: "error", Message: "不支持的同步实体类型"}
	}
}

func decodePayload[T any](raw json.RawMessage) (T, error) {
	var zero T
	if len(bytes.TrimSpace(raw)) == 0 {
		return zero, errs.BadRequest("缺少同步内容")
	}
	d := json.NewDecoder(bytes.NewReader(raw))
	d.UseNumber()
	d.DisallowUnknownFields()
	var out T
	if err := d.Decode(&out); err != nil {
		return zero, errs.Invalid()
	}
	return out, nil
}

func decodePatch(raw json.RawMessage) (httpx.Patch, error) {
	if len(bytes.TrimSpace(raw)) == 0 {
		return nil, errs.BadRequest("缺少同步内容")
	}
	var p httpx.Patch
	if err := json.Unmarshal(raw, &p); err != nil || p == nil {
		return nil, errs.Invalid()
	}
	return p, nil
}

func applyAccountOp(c *httpx.C, op PushOp) PushOpResult {
	if op.Op == "delete" {
		deleted, old, err := accounts.DeleteSync(c, op.EntityID, op.ClientKey)
		if err != nil {
			return mapOpError(op, err)
		}
		if !deleted {
			return PushOpResult{OpID: op.OpID, EntityType: op.EntityType, EntityID: op.EntityID, ClientKey: op.ClientKey, Status: "applied", Message: "记录已不存在"}
		}
		return PushOpResult{OpID: op.OpID, EntityType: op.EntityType, EntityID: old.ID, ClientKey: old.SyncUID, Status: "applied"}
	}
	patch, err := decodePatch(op.Payload)
	if err != nil {
		return mapOpError(op, err)
	}
	acc, err := accounts.UpsertSync(c, op.EntityID, op.ClientKey, patch)
	if err != nil {
		return mapOpError(op, err)
	}
	return PushOpResult{
		OpID:       op.OpID,
		EntityType: op.EntityType,
		EntityID:   acc.ID,
		ClientKey:  acc.SyncUID,
		Status:     "applied",
		Entity:     acc,
	}
}

func applyCatalogOp(c *httpx.C, op PushOp) PushOpResult {
	if op.Op == "delete" {
		deleted, uid, id, err := catalog.DeleteSync(c, op.EntityType, op.EntityID, op.ClientKey)
		if err != nil {
			return mapOpError(op, err)
		}
		if !deleted {
			return PushOpResult{OpID: op.OpID, EntityType: op.EntityType, EntityID: op.EntityID, ClientKey: op.ClientKey, Status: "applied", Message: "记录已不存在"}
		}
		return PushOpResult{OpID: op.OpID, EntityType: op.EntityType, EntityID: id, ClientKey: uid, Status: "applied"}
	}
	patch, err := decodePatch(op.Payload)
	if err != nil {
		return mapOpError(op, err)
	}
	item, uid, id, err := catalog.UpsertSync(c, op.EntityType, op.EntityID, op.ClientKey, patch)
	if err != nil {
		return mapOpError(op, err)
	}
	return PushOpResult{
		OpID:       op.OpID,
		EntityType: op.EntityType,
		EntityID:   id,
		ClientKey:  uid,
		Status:     "applied",
		Entity:     item,
	}
}

func applyBudgetOp(c *httpx.C, op PushOp) PushOpResult {
	if op.Op == "delete" {
		deleted, uid, id, err := budgets.DeleteSync(c, op.EntityID, op.ClientKey)
		if err != nil {
			return mapOpError(op, err)
		}
		if !deleted {
			return PushOpResult{OpID: op.OpID, EntityType: op.EntityType, EntityID: op.EntityID, ClientKey: op.ClientKey, Status: "applied", Message: "记录已不存在"}
		}
		return PushOpResult{OpID: op.OpID, EntityType: op.EntityType, EntityID: id, ClientKey: uid, Status: "applied"}
	}
	in, err := decodePayload[budgets.SyncInput](op.Payload)
	if err != nil {
		return mapOpError(op, err)
	}
	row, err := budgets.UpsertSync(c, op.ClientKey, in)
	if err != nil {
		return mapOpError(op, err)
	}
	return PushOpResult{
		OpID:       op.OpID,
		EntityType: op.EntityType,
		EntityID:   row.ID,
		ClientKey:  row.SyncUID,
		Status:     "applied",
		Entity:     row,
	}
}

func applyTransactionOp(c *httpx.C, op PushOp) PushOpResult {
	if op.Op == "delete" {
		deleted, id, key, err := ledger.DeleteSync(c, op.EntityID, op.ClientKey, op.BaseUpdatedAt)
		if err != nil {
			return mapOpError(op, err)
		}
		if !deleted {
			return PushOpResult{OpID: op.OpID, EntityType: op.EntityType, EntityID: op.EntityID, ClientKey: op.ClientKey, Status: "applied", Message: "记录已不存在"}
		}
		return PushOpResult{OpID: op.OpID, EntityType: op.EntityType, EntityID: id, ClientKey: key, Status: "applied"}
	}
	in, err := decodePayload[ledger.Input](op.Payload)
	if err != nil {
		return mapOpError(op, err)
	}
	if op.EntityID == 0 {
		if strings.TrimSpace(in.ClientKey) == "" {
			in.ClientKey = op.ClientKey
		}
		tx, dup, err := ledger.CreateWithDedup(c, in, "")
		if err != nil {
			return mapOpError(op, err)
		}
		status := "applied"
		if dup {
			status = "duplicate_ignored"
		}
		return PushOpResult{
			OpID:       op.OpID,
			EntityType: op.EntityType,
			EntityID:   tx.ID,
			ClientKey:  tx.ClientKey,
			Status:     status,
			Entity:     tx,
		}
	}
	base := op.BaseUpdatedAt
	if base == "" {
		base = in.BaseUpdatedAt
	}
	tx, prev, conflictPreserved, err := ledger.UpdateWithConflictPreservation(c, op.EntityID, in, base)
	if err != nil {
		var appErr *errs.AppError
		if errors.Is(err, sql.ErrNoRows) || (errors.As(err, &appErr) && appErr.Status == 404) {
			return PushOpResult{OpID: op.OpID, EntityType: op.EntityType, EntityID: op.EntityID, Status: "conflict", Message: "记录已被其他设备删除"}
		}
		return mapOpError(op, err)
	}
	return PushOpResult{
		OpID:                op.OpID,
		EntityType:          op.EntityType,
		EntityID:            tx.ID,
		ClientKey:           tx.ClientKey,
		Status:              "applied",
		ConflictPreserved:   conflictPreserved,
		Entity:              tx,
		PreviousTransaction: prev,
	}
}

func mapOpError(op PushOp, err error) PushOpResult {
	var appErr *errs.AppError
	if errors.As(err, &appErr) {
		status := "error"
		if appErr.Status == 409 {
			status = "conflict"
		}
		return PushOpResult{OpID: op.OpID, EntityType: op.EntityType, EntityID: op.EntityID, ClientKey: op.ClientKey, Status: status, Message: appErr.Message}
	}
	return PushOpResult{OpID: op.OpID, EntityType: op.EntityType, EntityID: op.EntityID, ClientKey: op.ClientKey, Status: "error", Message: "数据冲突或参数无效"}
}
