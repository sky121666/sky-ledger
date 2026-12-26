package serverapp

import (
	"context"
	"fmt"
	"net/http"

	"sky-ledger/internal/modules/accounts"
	"sky-ledger/internal/modules/catalog"
	modsync "sky-ledger/internal/modules/sync"
	"sky-ledger/internal/platform/db"
)

type queuedPushOp struct {
	ch db.SyncChange
	op modsync.PushOp
}

func (e *localSyncEngine) pushLocalChanges(ctx context.Context, store *db.DB, st *localSyncState, token string) (int, []LocalSyncConflict, error) {
	totalPushed := 0
	var conflicts []LocalSyncConflict
	syncedCatalog := false
	syncedAccounts := false

	for {
		rows, err := db.Select[db.SyncChange](
			store.RO,
			`select seq,entity_type,entity_id,client_key,op,payload_json,updated_at,actor_device_id
			 from sync_changes where seq>? order by seq asc limit ?`,
			st.LastPushedSeq, syncPushBatchSize,
		)
		if err != nil {
			return totalPushed, conflicts, err
		}
		if len(rows) == 0 {
			break
		}

		batch := make([]queuedPushOp, 0, len(rows))
		flush := func() error {
			if len(batch) == 0 {
				return nil
			}
			n, batchConflicts, err := e.sendPushBatch(ctx, store, st, token, batch)
			if err != nil {
				return err
			}
			totalPushed += n
			conflicts = append(conflicts, batchConflicts...)
			st.LastPushedSeq = batch[len(batch)-1].ch.Seq
			batch = batch[:0]
			return nil
		}

		for _, ch := range rows {
			if needsRemoteLookup(ch, st) && len(batch) > 0 {
				if err := flush(); err != nil {
					return totalPushed, conflicts, err
				}
			}
			if (ch.EntityType == "transactions" || ch.EntityType == "budgets" || ch.EntityType == "category_rules" || ch.EntityType == "recurring_rules" || ch.EntityType == "templates") && !syncedCatalog {
				_ = e.syncRemoteCategoryMap(ctx, store, st, token)
				syncedCatalog = true
			}
			if !syncedAccounts && needsAccountLookup(ch, st) {
				_ = e.syncRemoteAccountMap(ctx, store, st, token)
				syncedAccounts = true
			}
			op, ok, err := buildPushOp(ctx, store, st, ch)
			if err != nil {
				return totalPushed, conflicts, err
			}
			if !ok {
				if len(batch) == 0 {
					st.LastPushedSeq = ch.Seq
				}
				continue
			}
			batch = append(batch, queuedPushOp{ch: ch, op: op})
		}
		if err := flush(); err != nil {
			return totalPushed, conflicts, err
		}
		if len(rows) < syncPushBatchSize {
			break
		}
	}
	return totalPushed, conflicts, nil
}

func (e *localSyncEngine) syncRemoteBaseMaps(ctx context.Context, store *db.DB, st *localSyncState, token string) error {
	if err := e.syncRemoteAccountMap(ctx, store, st, token); err != nil {
		return err
	}
	return e.syncRemoteCategoryMap(ctx, store, st, token)
}

func (e *localSyncEngine) syncRemoteCategoryMap(ctx context.Context, store *db.DB, st *localSyncState, token string) error {
	var resp struct {
		Items []catalog.Category `json:"items"`
	}
	if err := e.doCloudJSON(ctx, *st, token, http.MethodGet, "/api/v1/categories", nil, &resp); err != nil {
		return err
	}
	locals, err := db.Select[catalog.Category](store.RO, "select id,sync_uid,name,type,icon,sort_order,is_default from categories")
	if err != nil {
		return err
	}
	for _, rc := range resp.Items {
		for _, lc := range locals {
			if (rc.SyncUID != "" && lc.SyncUID == rc.SyncUID) || (lc.Type == rc.Type && lc.Name == rc.Name) {
				st.IDMap.bind("categories", lc.ID, rc.ID)
				break
			}
		}
	}
	return nil
}

func (e *localSyncEngine) syncRemoteAccountMap(ctx context.Context, store *db.DB, st *localSyncState, token string) error {
	var resp struct {
		Items []accounts.Account `json:"items"`
	}
	if err := e.doCloudJSON(ctx, *st, token, http.MethodGet, "/api/v1/accounts?include_archived=true", nil, &resp); err != nil {
		return err
	}
	locals, err := db.Select[accounts.Account](store.RO, "select id,sync_uid,name,type from accounts")
	if err != nil {
		return err
	}
	for _, ra := range resp.Items {
		for _, la := range locals {
			if (ra.SyncUID != "" && la.SyncUID == ra.SyncUID) || (la.Type == ra.Type && la.Name == ra.Name) {
				st.IDMap.bind("accounts", la.ID, ra.ID)
				break
			}
		}
	}
	return nil
}

func (e *localSyncEngine) sendPushBatch(ctx context.Context, store *db.DB, st *localSyncState, token string, batch []queuedPushOp) (int, []LocalSyncConflict, error) {
	ops := make([]modsync.PushOp, len(batch))
	for i, item := range batch {
		ops[i] = item.op
	}
	req := modsync.PushRequest{
		BookEpoch:  st.BookEpoch,
		DeviceID:   st.DeviceID,
		Operations: ops,
	}
	var resp modsync.PushResponse
	if err := e.doCloudJSON(ctx, *st, token, http.MethodPost, "/api/v1/sync/push", req, &resp); err != nil {
		return 0, nil, err
	}
	if resp.BookEpoch != "" {
		st.BookEpoch = resp.BookEpoch
	}
	if len(resp.Results) != len(batch) {
		return 0, nil, fmt.Errorf("云端推送结果数量不匹配：期望 %d，实际 %d", len(batch), len(resp.Results))
	}
	pushed := 0
	var conflicts []LocalSyncConflict
	for i, res := range resp.Results {
		ch := batch[i].ch
		switch res.Status {
		case "applied", "duplicate_ignored":
			pushed++
			if ch.Op == "delete" {
				st.IDMap.unbindLocal(ch.EntityType, ch.EntityID)
				if ch.EntityType == "transactions" {
					delete(st.TxBaseVersions, ch.EntityID)
				}
				continue
			}
			if res.EntityID > 0 {
				st.IDMap.bind(ch.EntityType, ch.EntityID, res.EntityID)
			}
			if ch.EntityType == "transactions" {
				if updatedAt := extractEntityUpdatedAt(res.Entity); updatedAt != "" {
					st.TxBaseVersions[ch.EntityID] = updatedAt
				}
				if res.ConflictPreserved {
					conflicts = append(conflicts, LocalSyncConflict{
						TransactionID: ch.EntityID,
						Message:       "交易在云端和本地同时被修改，已保留云端旧版本到历史记录",
					})
					if res.PreviousTransaction != nil {
						_ = recordPushedConflictHistory(ctx, store, ch.EntityID, *res.PreviousTransaction)
					}
				}
			}
		case "conflict":
			msg := res.Message
			if msg == "" {
				msg = "同步发生冲突"
			}
			var txID int64
			if ch.EntityType == "transactions" {
				txID = ch.EntityID
			}
			conflicts = append(conflicts, LocalSyncConflict{TransactionID: txID, Message: msg})
		case "error":
			msg := res.Message
			if msg == "" {
				msg = "云端处理失败"
			}
			return pushed, conflicts, fmt.Errorf("云端推送失败(%s#%d): %s", ch.EntityType, ch.EntityID, msg)
		default:
			return pushed, conflicts, fmt.Errorf("云端返回未知推送状态 %q (%s#%d)", res.Status, ch.EntityType, ch.EntityID)
		}
	}
	return pushed, conflicts, nil
}

func extractEntityUpdatedAt(entity any) string {
	m, ok := entity.(map[string]any)
	if !ok {
		return ""
	}
	s, _ := m["updated_at"].(string)
	return s
}
