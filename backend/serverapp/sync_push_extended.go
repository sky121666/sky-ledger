package serverapp

import (
	"encoding/json"
	"fmt"

	"sky-ledger/internal/modules/budgets"
	"sky-ledger/internal/modules/inventory"
	"sky-ledger/internal/modules/ledger"
	"sky-ledger/internal/modules/liabilities"
	modsync "sky-ledger/internal/modules/sync"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/httpx"
)

func patchID(p httpx.Patch, key string) int64 {
	var id int64
	if p.Decode(key, &id) == nil && id > 0 {
		return id
	}
	return 0
}

func needsExtendedRemoteLookup(ch db.SyncChange, st *localSyncState) bool {
	switch ch.EntityType {
	case "recurring_rules", "templates":
		var p httpx.Patch
		if json.Unmarshal([]byte(ch.PayloadJSON), &p) != nil {
			return false
		}
		if id := patchID(p, "account_id"); id > 0 {
			if _, ok := st.IDMap.remoteID("accounts", id); !ok {
				return true
			}
		}
		if id := patchID(p, "to_account_id"); id > 0 {
			if _, ok := st.IDMap.remoteID("accounts", id); !ok {
				return true
			}
		}
		if id := patchID(p, "category_id"); id > 0 {
			if _, ok := st.IDMap.remoteID("categories", id); !ok {
				return true
			}
		}
	case "category_rules":
		var r ledger.CategoryRule
		if json.Unmarshal([]byte(ch.PayloadJSON), &r) == nil && r.CategoryID > 0 {
			_, ok := st.IDMap.remoteID("categories", r.CategoryID)
			return !ok
		}
	case "liabilities":
		var p liabilities.Plan
		if json.Unmarshal([]byte(ch.PayloadJSON), &p) == nil && p.AccountID != nil && *p.AccountID > 0 {
			_, ok := st.IDMap.remoteID("accounts", *p.AccountID)
			return !ok
		}
	case "card_settings":
		var cs liabilities.CardSettingsSync
		if json.Unmarshal([]byte(ch.PayloadJSON), &cs) == nil && cs.AccountID > 0 {
			_, ok := st.IDMap.remoteID("accounts", cs.AccountID)
			return !ok
		}
	case "share_plans":
		var sp ledger.SharePlanSyncRow
		if json.Unmarshal([]byte(ch.PayloadJSON), &sp) == nil && sp.TransactionID > 0 {
			_, ok := st.IDMap.remoteID("transactions", sp.TransactionID)
			return !ok
		}
	}
	return false
}

func needsExtendedAccountLookup(ch db.SyncChange, st *localSyncState) bool {
	switch ch.EntityType {
	case "recurring_rules", "templates":
		var p httpx.Patch
		if json.Unmarshal([]byte(ch.PayloadJSON), &p) != nil {
			return false
		}
		if id := patchID(p, "account_id"); id > 0 {
			if _, ok := st.IDMap.remoteID("accounts", id); !ok {
				return true
			}
		}
		if id := patchID(p, "to_account_id"); id > 0 {
			if _, ok := st.IDMap.remoteID("accounts", id); !ok {
				return true
			}
		}
	case "liabilities":
		var p liabilities.Plan
		if json.Unmarshal([]byte(ch.PayloadJSON), &p) == nil && p.AccountID != nil && *p.AccountID > 0 {
			_, ok := st.IDMap.remoteID("accounts", *p.AccountID)
			return !ok
		}
	case "card_settings":
		var cs liabilities.CardSettingsSync
		if json.Unmarshal([]byte(ch.PayloadJSON), &cs) == nil && cs.AccountID > 0 {
			_, ok := st.IDMap.remoteID("accounts", cs.AccountID)
			return !ok
		}
	}
	return false
}

func buildExtendedPushOp(st *localSyncState, ch db.SyncChange, op modsync.PushOp) (modsync.PushOp, bool, error) {
	switch ch.EntityType {
	case "recurring_rules", "templates":
		var p httpx.Patch
		if err := json.Unmarshal([]byte(ch.PayloadJSON), &p); err != nil || p == nil {
			return op, false, nil
		}
		delete(p, "id")
		delete(p, "sync_uid")
		if id := patchID(p, "account_id"); id > 0 {
			rid, ok := st.IDMap.remoteID("accounts", id)
			if !ok {
				return op, false, fmt.Errorf("缺少远端账户映射 accounts#%d", id)
			}
			_ = p.Set("account_id", rid)
		}
		if id := patchID(p, "to_account_id"); id > 0 {
			rid, ok := st.IDMap.remoteID("accounts", id)
			if !ok {
				return op, false, fmt.Errorf("缺少远端转入账户映射 accounts#%d", id)
			}
			_ = p.Set("to_account_id", rid)
		}
		if id := patchID(p, "category_id"); id > 0 {
			if rid, ok := st.IDMap.remoteID("categories", id); ok {
				_ = p.Set("category_id", rid)
			} else {
				delete(p, "category_id")
			}
		}
		raw, err := json.Marshal(p)
		if err != nil {
			return op, false, err
		}
		op.Payload = raw
		return op, true, nil

	case "category_rules":
		var r ledger.CategoryRule
		if err := json.Unmarshal([]byte(ch.PayloadJSON), &r); err != nil {
			return op, false, nil
		}
		catID, ok := st.IDMap.remoteID("categories", r.CategoryID)
		if !ok {
			return op, false, fmt.Errorf("缺少远端分类映射 categories#%d", r.CategoryID)
		}
		enabled := r.Enabled
		in := ledger.CategoryRuleSyncInput{
			Field:      r.Field,
			Mode:       r.Mode,
			Pattern:    r.Pattern,
			Type:       r.Type,
			CategoryID: catID,
			Priority:   r.Priority,
			Enabled:    &enabled,
			UpdatedAt:  r.UpdatedAt,
		}
		raw, err := json.Marshal(in)
		if err != nil {
			return op, false, err
		}
		op.Payload = raw
		return op, true, nil

	case "savings_goals":
		var g budgets.SavingsGoalSync
		if err := json.Unmarshal([]byte(ch.PayloadJSON), &g); err != nil {
			return op, false, nil
		}
		raw, err := json.Marshal(g)
		if err != nil {
			return op, false, err
		}
		op.Payload = raw
		return op, true, nil

	case "liabilities":
		var p liabilities.Plan
		if err := json.Unmarshal([]byte(ch.PayloadJSON), &p); err != nil {
			return op, false, nil
		}
		var accID *int64
		if p.AccountID != nil && *p.AccountID > 0 {
			if rid, ok := st.IDMap.remoteID("accounts", *p.AccountID); ok {
				accID = &rid
			}
		}
		raw, err := json.Marshal(map[string]any{
			"name": p.Name, "account_id": accID, "total_cents": p.TotalCents,
			"remaining_cents": p.RemainingCents, "installment_cents": p.InstallmentCents,
			"total_periods": p.TotalPeriods, "paid_periods": p.PaidPeriods,
			"due_day": p.DueDay, "next_due_date": p.NextDueDate, "status": p.Status, "note": p.Note,
		})
		if err != nil {
			return op, false, err
		}
		op.Payload = raw
		return op, true, nil

	case "lendings":
		var l liabilities.Lending
		if err := json.Unmarshal([]byte(ch.PayloadJSON), &l); err != nil {
			return op, false, nil
		}
		raw, err := json.Marshal(map[string]any{
			"direction": l.Direction, "counterparty": l.Counterparty,
			"principal_cents": l.PrincipalCents, "remaining_cents": l.RemainingCents,
			"due_date": l.DueDate, "status": l.Status, "note": l.Note,
		})
		if err != nil {
			return op, false, err
		}
		op.Payload = raw
		return op, true, nil

	case "card_settings":
		var cs liabilities.CardSettingsSync
		if err := json.Unmarshal([]byte(ch.PayloadJSON), &cs); err != nil {
			return op, false, nil
		}
		accID, ok := st.IDMap.remoteID("accounts", cs.AccountID)
		if !ok {
			return op, false, fmt.Errorf("缺少远端账户映射 accounts#%d", cs.AccountID)
		}
		cs.AccountID = accID
		op.EntityID = accID
		raw, err := json.Marshal(cs)
		if err != nil {
			return op, false, err
		}
		op.Payload = raw
		return op, true, nil

	case "inventory_items":
		var it inventory.Item
		if err := json.Unmarshal([]byte(ch.PayloadJSON), &it); err != nil {
			return op, false, nil
		}
		raw, err := json.Marshal(map[string]any{
			"name": it.Name, "category": it.Category, "is_medicine": it.IsMedicine,
			"barcode": it.Barcode, "unit": it.Unit, "needs_restock": it.NeedsRestock,
			"snoozed_until": it.SnoozedUntil, "note": it.Note,
		})
		if err != nil {
			return op, false, err
		}
		op.Payload = raw
		return op, true, nil

	case "share_plans":
		var sp ledger.SharePlanSyncRow
		if err := json.Unmarshal([]byte(ch.PayloadJSON), &sp); err != nil {
			return op, false, nil
		}
		txID, ok := st.IDMap.remoteID("transactions", sp.TransactionID)
		if !ok {
			return op, false, fmt.Errorf("缺少远端交易映射 transactions#%d", sp.TransactionID)
		}
		in := ledger.SharePlanSyncInput{
			TransactionID:    txID,
			Mode:             sp.Mode,
			BasisCents:       sp.BasisCents,
			ExpectedCents:    sp.ExpectedCents,
			ParticipantsJSON: sp.ParticipantsJSON,
		}
		raw, err := json.Marshal(in)
		if err != nil {
			return op, false, err
		}
		op.Payload = raw
		return op, true, nil
	default:
		return op, false, nil
	}
}
