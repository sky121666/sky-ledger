package serverapp

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"

	"sky-ledger/internal/modules/budgets"
	"sky-ledger/internal/modules/catalog"
	"sky-ledger/internal/modules/ledger"
	modsync "sky-ledger/internal/modules/sync"
	"sky-ledger/internal/platform/db"
)

func needsRemoteLookup(ch db.SyncChange, st *localSyncState) bool {
	if ch.Op != "upsert" {
		return false
	}
	if ch.EntityType == "transactions" {
		var tx ledger.Transaction
		if json.Unmarshal([]byte(ch.PayloadJSON), &tx) != nil {
			return false
		}
		if _, ok := st.IDMap.remoteID("accounts", tx.AccountID); !ok {
			return true
		}
		if tx.ToAccountID != nil && *tx.ToAccountID > 0 {
			if _, ok := st.IDMap.remoteID("accounts", *tx.ToAccountID); !ok {
				return true
			}
		}
		if tx.CategoryID != nil && *tx.CategoryID > 0 {
			if _, ok := st.IDMap.remoteID("categories", *tx.CategoryID); !ok {
				return true
			}
		}
		if tx.RefundOfID != nil && *tx.RefundOfID > 0 {
			if _, ok := st.IDMap.remoteID("transactions", *tx.RefundOfID); !ok {
				return true
			}
		}
	}
	if ch.EntityType == "budgets" {
		var b budgets.SyncRow
		if json.Unmarshal([]byte(ch.PayloadJSON), &b) != nil {
			return false
		}
		if b.CategoryID != nil && *b.CategoryID > 0 {
			if _, ok := st.IDMap.remoteID("categories", *b.CategoryID); !ok {
				return true
			}
		}
	}
	return needsExtendedRemoteLookup(ch, st)
}

func needsAccountLookup(ch db.SyncChange, st *localSyncState) bool {
	if ch.Op != "upsert" {
		return false
	}
	if ch.EntityType == "transactions" {
		var tx ledger.Transaction
		if json.Unmarshal([]byte(ch.PayloadJSON), &tx) != nil {
			return false
		}
		if _, ok := st.IDMap.remoteID("accounts", tx.AccountID); !ok {
			return true
		}
		if tx.ToAccountID != nil && *tx.ToAccountID > 0 {
			if _, ok := st.IDMap.remoteID("accounts", *tx.ToAccountID); !ok {
				return true
			}
		}
		return false
	}
	return needsExtendedAccountLookup(ch, st)
}

func buildPushOp(ctx context.Context, store *db.DB, st *localSyncState, ch db.SyncChange) (modsync.PushOp, bool, error) {
	remoteID, _ := st.IDMap.remoteID(ch.EntityType, ch.EntityID)
	op := modsync.PushOp{
		OpID:       fmt.Sprintf("local-%s-%d", st.DeviceID, ch.Seq),
		EntityType: ch.EntityType,
		Op:         ch.Op,
		EntityID:   remoteID,
		ClientKey:  strings.TrimSpace(ch.ClientKey),
	}
	if ch.Op == "delete" {
		if ch.EntityType == "transactions" {
			op.BaseUpdatedAt = st.TxBaseVersions[ch.EntityID]
		}
		return op, true, nil
	}

	switch ch.EntityType {
	case "accounts":
		var p remoteAccountPayload
		if err := json.Unmarshal([]byte(ch.PayloadJSON), &p); err != nil {
			return op, false, nil
		}
		raw, err := json.Marshal(map[string]any{
			"name": p.Name, "type": p.Type, "icon": p.Icon,
			"initial_balance_cents": p.InitialBalanceCents, "credit_limit_cents": p.CreditLimitCents,
			"note": p.Note, "is_archived": p.IsArchived, "sort_order": p.SortOrder,
		})
		if err != nil {
			return op, false, err
		}
		op.Payload = raw
		return op, true, nil

	case "categories":
		var p catalog.Category
		if err := json.Unmarshal([]byte(ch.PayloadJSON), &p); err != nil {
			return op, false, nil
		}
		raw, err := json.Marshal(map[string]any{
			"name": p.Name, "type": p.Type, "icon": p.Icon, "sort_order": p.SortOrder,
		})
		if err != nil {
			return op, false, err
		}
		op.Payload = raw
		return op, true, nil

	case "tags":
		var p catalog.Tag
		if err := json.Unmarshal([]byte(ch.PayloadJSON), &p); err != nil {
			return op, false, nil
		}
		raw, err := json.Marshal(map[string]any{"name": p.Name})
		if err != nil {
			return op, false, err
		}
		op.Payload = raw
		return op, true, nil

	case "budgets":
		var p budgets.SyncRow
		if err := json.Unmarshal([]byte(ch.PayloadJSON), &p); err != nil || p.LimitCents == nil {
			return op, false, nil
		}
		in := budgets.SyncInput{Month: p.Month, LimitCents: p.LimitCents}
		if p.CategoryID != nil && *p.CategoryID > 0 {
			if cid, ok := st.IDMap.remoteID("categories", *p.CategoryID); ok {
				in.CategoryID = &cid
			}
		}
		raw, err := json.Marshal(in)
		if err != nil {
			return op, false, err
		}
		op.Payload = raw
		return op, true, nil

	case "transactions":
		var tx ledger.Transaction
		if err := json.Unmarshal([]byte(ch.PayloadJSON), &tx); err != nil {
			return op, false, nil
		}
		accID, ok := st.IDMap.remoteID("accounts", tx.AccountID)
		if !ok {
			return op, false, fmt.Errorf("缺少远端账户映射 accounts#%d", tx.AccountID)
		}
		if op.ClientKey == "" {
			op.ClientKey = strings.TrimSpace(tx.ClientKey)
		}
		if op.ClientKey == "" {
			op.ClientKey = fmt.Sprintf("local:%s:tx:%d", st.DeviceID, ch.EntityID)
			_, _ = store.RW.ExecContext(ctx, "update transactions set client_key=? where id=? and client_key=''", op.ClientKey, ch.EntityID)
		}
		in := ledger.Input{
			Type:             tx.Type,
			AmountCents:      tx.AmountCents,
			AccountID:        accID,
			Tags:             tx.Tags,
			OccurredOn:       tx.OccurredOn,
			Remark:           tx.Remark,
			ClientKey:        op.ClientKey,
			ExternalSource:   tx.ExternalSource,
			ExternalRef:      tx.ExternalRef,
			ExcludeFromStats: tx.ExcludeFromStats,
			ForceDuplicate:   true,
		}
		if tx.ToAccountID != nil && *tx.ToAccountID > 0 {
			if id, ok := st.IDMap.remoteID("accounts", *tx.ToAccountID); ok {
				in.ToAccountID = &id
			} else {
				return op, false, fmt.Errorf("缺少远端转入账户映射 accounts#%d", *tx.ToAccountID)
			}
		}
		if tx.CategoryID != nil && *tx.CategoryID > 0 {
			if id, ok := st.IDMap.remoteID("categories", *tx.CategoryID); ok {
				in.CategoryID = &id
			}
		}
		if tx.RefundOfID != nil && *tx.RefundOfID > 0 {
			if id, ok := st.IDMap.remoteID("transactions", *tx.RefundOfID); ok {
				in.RefundOfID = &id
			}
		}
		if op.EntityID > 0 {
			op.BaseUpdatedAt = st.TxBaseVersions[ch.EntityID]
		}
		raw, err := json.Marshal(in)
		if err != nil {
			return op, false, err
		}
		op.Payload = raw
		return op, true, nil
	default:
		return buildExtendedPushOp(st, ch, op)
	}
}
