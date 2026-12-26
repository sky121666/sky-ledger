package serverapp

import (
	"context"
	"encoding/json"
	"strings"

	"sky-ledger/internal/modules/budgets"
	"sky-ledger/internal/modules/catalog"
	"sky-ledger/internal/modules/sync"
	"sky-ledger/internal/platform/db"
)

type remoteAccountPayload struct {
	ID                  int64  `json:"id"`
	SyncUID             string `json:"sync_uid"`
	Name                string `json:"name"`
	Type                string `json:"type"`
	Icon                string `json:"icon"`
	InitialBalanceCents int64  `json:"initial_balance_cents"`
	CreditLimitCents    int64  `json:"credit_limit_cents"`
	Note                string `json:"note"`
	IsArchived          bool   `json:"is_archived"`
	SortOrder           int64  `json:"sort_order"`
}

func applyRemoteChangePage(ctx context.Context, store *db.DB, st *localSyncState, changes []sync.ChangeItem) (int, error) {
	if len(changes) == 0 {
		return 0, nil
	}
	work := st.clone()
	applied := 0
	err := store.WithTx(ctx, func(tx *db.Tx) error {
		touchedAccounts := map[int64]bool{}
		for _, ch := range changes {
			var err error
			switch ch.EntityType {
			case "accounts":
				err = applyRemoteAccount(tx, &work, ch, touchedAccounts)
			case "categories":
				err = applyRemoteCategory(tx, &work, ch)
			case "tags":
				err = applyRemoteTag(tx, &work, ch)
			case "budgets":
				err = applyRemoteBudget(tx, &work, ch)
			case "transactions":
				err = applyRemoteTransaction(tx, &work, ch, touchedAccounts)
			default:
				var handled bool
				handled, err = applyRemoteExtendedChange(tx, &work, ch)
				if !handled {
					continue
				}
			}
			if err != nil {
				return err
			}
			applied++
		}
		return recalcAccountBalances(tx, touchedAccounts)
	})
	if err != nil {
		return 0, err
	}
	*st = work
	return applied, nil
}

func applyRemoteAccount(tx *db.Tx, st *localSyncState, ch sync.ChangeItem, touched map[int64]bool) error {
	localID := findLocalByUIDOrMap(tx, st, "accounts", ch.EntityID, ch.ClientKey)
	if ch.Op == "delete" {
		if localID > 0 {
			_, _ = tx.Exec("delete from duplicate_ignore_rules where account_id=?", localID)
			if _, err := tx.Exec("delete from accounts where id=?", localID); err != nil {
				return err
			}
			st.IDMap.unbindLocal("accounts", localID)
		}
		return nil
	}
	var p remoteAccountPayload
	if err := json.Unmarshal(ch.Payload, &p); err != nil {
		return err
	}
	uid := strings.TrimSpace(ch.ClientKey)
	if uid == "" {
		uid = strings.TrimSpace(p.SyncUID)
	}
	archived := int64(0)
	if p.IsArchived {
		archived = 1
	}
	if localID > 0 {
		if _, err := tx.Exec(
			`update accounts set name=?,type=?,icon=?,initial_balance_cents=?,credit_limit_cents=?,note=?,is_archived=?,sort_order=?,sync_uid=case when ?<>'' then ? else sync_uid end where id=?`,
			p.Name, p.Type, p.Icon, p.InitialBalanceCents, p.CreditLimitCents, p.Note, archived, p.SortOrder, uid, uid, localID,
		); err != nil {
			return err
		}
	} else {
		var err error
		localID, err = db.Insert(
			tx,
			`insert into accounts(name,type,icon,initial_balance_cents,balance_cents,credit_limit_cents,note,is_archived,sort_order,sync_uid) values(?,?,?,?,?,?,?,?,?,?)`,
			p.Name, p.Type, p.Icon, p.InitialBalanceCents, p.InitialBalanceCents, p.CreditLimitCents, p.Note, archived, p.SortOrder, uid,
		)
		if err != nil {
			return err
		}
	}
	st.IDMap.bind("accounts", localID, ch.EntityID)
	touched[localID] = true
	return nil
}

func applyRemoteCategory(tx *db.Tx, st *localSyncState, ch sync.ChangeItem) error {
	localID := findLocalByUIDOrMap(tx, st, "categories", ch.EntityID, ch.ClientKey)
	if ch.Op == "delete" {
		if localID > 0 {
			if _, err := tx.Exec("delete from categories where id=?", localID); err != nil {
				return err
			}
			st.IDMap.unbindLocal("categories", localID)
		}
		return nil
	}
	var p catalog.Category
	if err := json.Unmarshal(ch.Payload, &p); err != nil {
		return err
	}
	uid := strings.TrimSpace(ch.ClientKey)
	if uid == "" {
		uid = strings.TrimSpace(p.SyncUID)
	}
	if localID == 0 {
		_ = tx.QueryRow("select id from categories where type=? and name=?", p.Type, p.Name).Scan(&localID)
	}
	isDef := int64(0)
	if p.IsDefault {
		isDef = 1
	}
	if localID > 0 {
		if _, err := tx.Exec(
			`update categories set name=?,icon=?,sort_order=?,sync_uid=case when ?<>'' then ? else sync_uid end where id=?`,
			p.Name, p.Icon, p.SortOrder, uid, uid, localID,
		); err != nil {
			return err
		}
	} else {
		var err error
		localID, err = db.Insert(
			tx,
			`insert into categories(name,type,icon,sort_order,is_default,sync_uid) values(?,?,?,?,?,?)`,
			p.Name, p.Type, p.Icon, p.SortOrder, isDef, uid,
		)
		if err != nil {
			return err
		}
	}
	st.IDMap.bind("categories", localID, ch.EntityID)
	return nil
}

func applyRemoteTag(tx *db.Tx, st *localSyncState, ch sync.ChangeItem) error {
	localID := findLocalByUIDOrMap(tx, st, "tags", ch.EntityID, ch.ClientKey)
	if ch.Op == "delete" {
		if localID > 0 {
			if _, err := tx.Exec("delete from tags where id=?", localID); err != nil {
				return err
			}
			st.IDMap.unbindLocal("tags", localID)
		}
		return nil
	}
	var p catalog.Tag
	if err := json.Unmarshal(ch.Payload, &p); err != nil {
		return err
	}
	uid := strings.TrimSpace(ch.ClientKey)
	if uid == "" {
		uid = strings.TrimSpace(p.SyncUID)
	}
	if localID == 0 {
		_ = tx.QueryRow("select id from tags where name=?", p.Name).Scan(&localID)
	}
	if localID > 0 {
		if _, err := tx.Exec(
			`update tags set name=?,sync_uid=case when ?<>'' then ? else sync_uid end where id=?`,
			p.Name, uid, uid, localID,
		); err != nil {
			return err
		}
	} else {
		var err error
		localID, err = db.Insert(tx, `insert into tags(name,sync_uid) values(?,?)`, p.Name, uid)
		if err != nil {
			return err
		}
	}
	st.IDMap.bind("tags", localID, ch.EntityID)
	return nil
}

func applyRemoteBudget(tx *db.Tx, st *localSyncState, ch sync.ChangeItem) error {
	localID := findLocalByUIDOrMap(tx, st, "budgets", ch.EntityID, ch.ClientKey)
	if ch.Op == "delete" {
		if localID > 0 {
			if _, err := tx.Exec("delete from budgets where id=?", localID); err != nil {
				return err
			}
			st.IDMap.unbindLocal("budgets", localID)
		}
		return nil
	}
	var p budgets.SyncRow
	if err := json.Unmarshal(ch.Payload, &p); err != nil {
		return err
	}
	if p.LimitCents == nil {
		return nil
	}
	var localCatID *int64
	if p.CategoryID != nil && *p.CategoryID > 0 {
		if cid, ok := st.IDMap.localID("categories", *p.CategoryID); ok {
			localCatID = &cid
		}
	}
	uid := strings.TrimSpace(ch.ClientKey)
	if uid == "" {
		uid = strings.TrimSpace(p.SyncUID)
	}
	if localID == 0 {
		_ = tx.QueryRow("select id from budgets where month=? and coalesce(category_id,0)=coalesce(?,0)", p.Month, localCatID).Scan(&localID)
	}
	if localID > 0 {
		if _, err := tx.Exec(
			`update budgets set month=?,category_id=?,limit_cents=?,sync_uid=case when ?<>'' then ? else sync_uid end where id=?`,
			p.Month, localCatID, *p.LimitCents, uid, uid, localID,
		); err != nil {
			return err
		}
	} else {
		var err error
		localID, err = db.Insert(tx, `insert into budgets(month,category_id,limit_cents,sync_uid) values(?,?,?,?)`, p.Month, localCatID, *p.LimitCents, uid)
		if err != nil {
			return err
		}
	}
	st.IDMap.bind("budgets", localID, ch.EntityID)
	return nil
}
