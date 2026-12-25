package sync

import (
	"sky-ledger/internal/modules/budgets"
	"sky-ledger/internal/modules/inventory"
	"sky-ledger/internal/modules/ledger"
	"sky-ledger/internal/modules/liabilities"
	"sky-ledger/internal/platform/httpx"
)

func deletedResult(op PushOp, deleted bool, id int64, uid string) PushOpResult {
	if !deleted {
		return PushOpResult{OpID: op.OpID, EntityType: op.EntityType, EntityID: op.EntityID, ClientKey: op.ClientKey, Status: "applied", Message: "记录已不存在"}
	}
	return PushOpResult{OpID: op.OpID, EntityType: op.EntityType, EntityID: id, ClientKey: uid, Status: "applied"}
}

func appliedResult(op PushOp, id int64, uid string, entity any) PushOpResult {
	return PushOpResult{
		OpID:       op.OpID,
		EntityType: op.EntityType,
		EntityID:   id,
		ClientKey:  uid,
		Status:     "applied",
		Entity:     entity,
	}
}

func applyLibraryOp(c *httpx.C, op PushOp) PushOpResult {
	table := "templates"
	if op.EntityType == "recurring_rules" {
		table = "recurring"
	}
	if op.Op == "delete" {
		deleted, uid, id, err := ledger.DeleteLibrarySync(c, table, op.EntityID, op.ClientKey)
		if err != nil {
			return mapOpError(op, err)
		}
		return deletedResult(op, deleted, id, uid)
	}
	patch, err := decodePatch(op.Payload)
	if err != nil {
		return mapOpError(op, err)
	}
	item, uid, id, err := ledger.UpsertLibrarySync(c, table, op.EntityID, op.ClientKey, patch)
	if err != nil {
		return mapOpError(op, err)
	}
	return appliedResult(op, id, uid, item)
}

func applyCategoryRuleOp(c *httpx.C, op PushOp) PushOpResult {
	if op.Op == "delete" {
		deleted, uid, id, err := ledger.DeleteCategoryRuleSync(c, op.EntityID, op.ClientKey)
		if err != nil {
			return mapOpError(op, err)
		}
		return deletedResult(op, deleted, id, uid)
	}
	in, err := decodePayload[ledger.CategoryRuleSyncInput](op.Payload)
	if err != nil {
		return mapOpError(op, err)
	}
	row, err := ledger.UpsertCategoryRuleSync(c, op.EntityID, op.ClientKey, in)
	if err != nil {
		return mapOpError(op, err)
	}
	return appliedResult(op, row.ID, row.SyncUID, row)
}

func applySavingsGoalOp(c *httpx.C, op PushOp) PushOpResult {
	if op.Op == "delete" {
		deleted, uid, id, err := budgets.DeleteSavingsGoalSync(c, op.EntityID, op.ClientKey)
		if err != nil {
			return mapOpError(op, err)
		}
		return deletedResult(op, deleted, id, uid)
	}
	in, err := decodePayload[budgets.SavingsGoalSync](op.Payload)
	if err != nil {
		return mapOpError(op, err)
	}
	row, err := budgets.UpsertSavingsGoalSync(c, op.EntityID, op.ClientKey, in)
	if err != nil {
		return mapOpError(op, err)
	}
	return appliedResult(op, row.ID, row.SyncUID, row)
}

func applyLiabilityPlanOp(c *httpx.C, op PushOp) PushOpResult {
	if op.Op == "delete" {
		deleted, uid, id, err := liabilities.DeletePlanSync(c, op.EntityID, op.ClientKey)
		if err != nil {
			return mapOpError(op, err)
		}
		return deletedResult(op, deleted, id, uid)
	}
	patch, err := decodePatch(op.Payload)
	if err != nil {
		return mapOpError(op, err)
	}
	row, err := liabilities.UpsertPlanSync(c, op.EntityID, op.ClientKey, patch)
	if err != nil {
		return mapOpError(op, err)
	}
	return appliedResult(op, row.ID, row.SyncUID, row)
}

func applyLendingOp(c *httpx.C, op PushOp) PushOpResult {
	if op.Op == "delete" {
		deleted, uid, id, err := liabilities.DeleteLendingSync(c, op.EntityID, op.ClientKey)
		if err != nil {
			return mapOpError(op, err)
		}
		return deletedResult(op, deleted, id, uid)
	}
	patch, err := decodePatch(op.Payload)
	if err != nil {
		return mapOpError(op, err)
	}
	row, err := liabilities.UpsertLendingSync(c, op.EntityID, op.ClientKey, patch)
	if err != nil {
		return mapOpError(op, err)
	}
	return appliedResult(op, row.ID, row.SyncUID, row)
}

func applyCardSettingsOp(c *httpx.C, op PushOp) PushOpResult {
	if op.Op == "delete" {
		deleted, uid, id, err := liabilities.DeleteCardSettingsSync(c, op.EntityID, op.ClientKey)
		if err != nil {
			return mapOpError(op, err)
		}
		return deletedResult(op, deleted, id, uid)
	}
	in, err := decodePayload[liabilities.CardSettingsSync](op.Payload)
	if err != nil {
		return mapOpError(op, err)
	}
	row, err := liabilities.UpsertCardSettingsSync(c, op.EntityID, op.ClientKey, in)
	if err != nil {
		return mapOpError(op, err)
	}
	return appliedResult(op, row.AccountID, row.SyncUID, row)
}

func applyInventoryItemOp(c *httpx.C, op PushOp) PushOpResult {
	if op.Op == "delete" {
		deleted, uid, id, err := inventory.DeleteSync(c, op.EntityID, op.ClientKey)
		if err != nil {
			return mapOpError(op, err)
		}
		return deletedResult(op, deleted, id, uid)
	}
	patch, err := decodePatch(op.Payload)
	if err != nil {
		return mapOpError(op, err)
	}
	row, err := inventory.UpsertSync(c, op.EntityID, op.ClientKey, patch)
	if err != nil {
		return mapOpError(op, err)
	}
	return appliedResult(op, row.ID, row.SyncUID, row)
}

func applySharePlanOp(c *httpx.C, op PushOp) PushOpResult {
	if op.Op == "delete" {
		deleted, uid, id, err := ledger.DeleteSharePlanSync(c, op.EntityID, op.ClientKey)
		if err != nil {
			return mapOpError(op, err)
		}
		return deletedResult(op, deleted, id, uid)
	}
	in, err := decodePayload[ledger.SharePlanSyncInput](op.Payload)
	if err != nil {
		return mapOpError(op, err)
	}
	row, err := ledger.UpsertSharePlanSync(c, op.EntityID, op.ClientKey, in)
	if err != nil {
		return mapOpError(op, err)
	}
	return appliedResult(op, row.ID, row.SyncUID, row)
}
