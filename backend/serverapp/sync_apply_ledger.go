package serverapp

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"

	"sky-ledger/internal/modules/accounts"
	"sky-ledger/internal/modules/ledger"
	"sky-ledger/internal/modules/sync"
	"sky-ledger/internal/platform/db"
)

func applyRemoteTransaction(tx *db.Tx, st *localSyncState, ch sync.ChangeItem, touched map[int64]bool) error {
	localID := findLocalTransaction(tx, st, ch.EntityID, ch.ClientKey)
	if ch.Op == "delete" {
		if localID > 0 {
			old, err := loadLocalTx(tx, localID)
			if err == nil {
				if err := postLocalTxLog(tx, old, true, ch.UpdatedAt); err != nil {
					return err
				}
				markTxAccounts(old, touched)
				_ = insertLocalTxHistory(tx, "delete", &old, nil, ch.UpdatedAt)
			}
			if _, err := tx.Exec("delete from transactions where id=?", localID); err != nil {
				return err
			}
			st.IDMap.unbindLocal("transactions", localID)
			delete(st.TxBaseVersions, localID)
		}
		return nil
	}
	var remote ledger.Transaction
	if err := json.Unmarshal(ch.Payload, &remote); err != nil {
		return err
	}
	accID, ok := st.IDMap.localID("accounts", remote.AccountID)
	if !ok {
		return fmt.Errorf("拉取交易失败：缺少本地账户映射 accounts#%d", remote.AccountID)
	}
	var toAccID *int64
	if remote.ToAccountID != nil && *remote.ToAccountID > 0 {
		if id, ok := st.IDMap.localID("accounts", *remote.ToAccountID); ok {
			toAccID = &id
		} else {
			return fmt.Errorf("拉取交易失败：缺少本地转入账户映射 accounts#%d", *remote.ToAccountID)
		}
	}
	var catID *int64
	if remote.CategoryID != nil && *remote.CategoryID > 0 {
		if id, ok := st.IDMap.localID("categories", *remote.CategoryID); ok {
			catID = &id
		} else if remote.CategoryName != "" {
			var byName int64
			if err := tx.QueryRow("select id from categories where type=? and name=?", remote.Type, remote.CategoryName).Scan(&byName); err == nil && byName > 0 {
				st.IDMap.bind("categories", byName, *remote.CategoryID)
				catID = &byName
			}
		}
	}
	var refundOfID *int64
	if remote.RefundOfID != nil && *remote.RefundOfID > 0 {
		if id, ok := st.IDMap.localID("transactions", *remote.RefundOfID); ok {
			refundOfID = &id
		}
	}
	tags := remote.Tags
	if tags == nil {
		tags = ledger.Tags{}
	}
	tagsJSON, err := json.Marshal(tags)
	if err != nil {
		return err
	}
	excl := int64(0)
	if remote.ExcludeFromStats {
		excl = 1
	}
	stamp := remote.UpdatedAt
	if stamp == "" {
		stamp = ch.UpdatedAt
	}
	createdAt := remote.CreatedAt
	if createdAt == "" {
		createdAt = stamp
	}
	clientKey := strings.TrimSpace(remote.ClientKey)
	if clientKey == "" {
		clientKey = strings.TrimSpace(ch.ClientKey)
	}
	if localID > 0 {
		old, err := loadLocalTx(tx, localID)
		if err != nil {
			return err
		}
		same := txMatchesRemote(old, remote, accID, toAccID, catID, refundOfID)
		if _, err := tx.Exec(
			`update transactions set type=?,amount_cents=?,account_id=?,to_account_id=?,category_id=?,tags=?,occurred_on=?,remark=?,client_key=case when ?<>'' then ? else client_key end,external_source=?,external_ref=?,exclude_from_stats=?,refund_of_id=?,updated_at=? where id=?`,
			remote.Type, remote.AmountCents, accID, toAccID, catID, string(tagsJSON), remote.OccurredOn, remote.Remark, clientKey, clientKey, remote.ExternalSource, remote.ExternalRef, excl, refundOfID, stamp, localID,
		); err != nil {
			return err
		}
		if !same {
			next, err := loadLocalTx(tx, localID)
			if err != nil {
				return err
			}
			if err := postLocalTxLog(tx, old, true, stamp); err != nil {
				return err
			}
			if err := postLocalTxLog(tx, next, false, stamp); err != nil {
				return err
			}
			markTxAccounts(old, touched)
			markTxAccounts(next, touched)
			_ = insertLocalTxHistory(tx, "update", &old, &next, stamp)
		}
	} else {
		localID, err = db.Insert(
			tx,
			`insert into transactions(type,amount_cents,account_id,to_account_id,category_id,tags,occurred_on,remark,client_key,external_source,external_ref,exclude_from_stats,refund_of_id,suspect_of_id,updated_at,created_at) values(?,?,?,?,?,?,?,?,?,?,?,?,?,null,?,?)`,
			remote.Type, remote.AmountCents, accID, toAccID, catID, string(tagsJSON), remote.OccurredOn, remote.Remark, clientKey, remote.ExternalSource, remote.ExternalRef, excl, refundOfID, stamp, createdAt,
		)
		if err != nil {
			return err
		}
		next, err := loadLocalTx(tx, localID)
		if err != nil {
			return err
		}
		if err := postLocalTxLog(tx, next, false, createdAt); err != nil {
			return err
		}
		markTxAccounts(next, touched)
		_ = insertLocalTxHistory(tx, "create", nil, &next, createdAt)
	}
	st.IDMap.bind("transactions", localID, ch.EntityID)
	st.TxBaseVersions[localID] = stamp
	return nil
}

func findLocalByUIDOrMap(tx *db.Tx, st *localSyncState, table string, remoteID int64, uid string) int64 {
	if uid = strings.TrimSpace(uid); uid != "" {
		var id int64
		if err := tx.QueryRow("select id from "+table+" where sync_uid=?", uid).Scan(&id); err == nil && id > 0 {
			return id
		}
	}
	if id, ok := st.IDMap.localID(table, remoteID); ok {
		var exists int64
		if err := tx.QueryRow("select id from "+table+" where id=?", id).Scan(&exists); err == nil && exists > 0 {
			return exists
		}
	}
	return 0
}

func findLocalTransaction(tx *db.Tx, st *localSyncState, remoteID int64, clientKey string) int64 {
	if clientKey = strings.TrimSpace(clientKey); clientKey != "" {
		var id int64
		if err := tx.QueryRow("select id from transactions where client_key=?", clientKey).Scan(&id); err == nil && id > 0 {
			return id
		}
	}
	if id, ok := st.IDMap.localID("transactions", remoteID); ok {
		var exists int64
		if err := tx.QueryRow("select id from transactions where id=?", id).Scan(&exists); err == nil && exists > 0 {
			return exists
		}
	}
	return 0
}

func loadLocalTx(q db.Query, id int64) (ledger.Transaction, error) {
	return db.One[ledger.Transaction](q, ledger.Select+"where t.id=?", id)
}

func markTxAccounts(t ledger.Transaction, touched map[int64]bool) {
	if t.AccountID > 0 {
		touched[t.AccountID] = true
	}
	if t.ToAccountID != nil && *t.ToAccountID > 0 {
		touched[*t.ToAccountID] = true
	}
}

func ptrEq(a, b *int64) bool {
	return (a == nil && b == nil) || (a != nil && b != nil && *a == *b)
}

func txMatchesRemote(old, remote ledger.Transaction, accID int64, toAccID, catID, refundOfID *int64) bool {
	return old.Type == remote.Type &&
		old.AmountCents == remote.AmountCents &&
		old.AccountID == accID &&
		ptrEq(old.ToAccountID, toAccID) &&
		ptrEq(old.CategoryID, catID) &&
		ptrEq(old.RefundOfID, refundOfID) &&
		old.OccurredOn == remote.OccurredOn &&
		old.Remark == remote.Remark &&
		old.ExcludeFromStats == remote.ExcludeFromStats &&
		slices.Equal(old.Tags, remote.Tags)
}

func postLocalTxLog(tx *db.Tx, t ledger.Transaction, reverse bool, stamp string) error {
	if stamp == "" {
		stamp = time.Now().UTC().Format(time.RFC3339)
	}
	n := t.AmountCents
	if t.Type != "income" {
		n = -n
	}
	logType := t.Type
	if reverse {
		n = -n
		logType = "reversal"
	}
	if err := insertAccountLogRow(tx, t.AccountID, t.ID, logType, n, t.OccurredOn, t.Remark, t.CategoryName, t.CategoryIcon, stamp); err != nil {
		return err
	}
	if t.ToAccountID != nil && *t.ToAccountID > 0 {
		return insertAccountLogRow(tx, *t.ToAccountID, t.ID, logType, -n, t.OccurredOn, t.Remark, t.CategoryName, t.CategoryIcon, stamp)
	}
	return nil
}

func insertAccountLogRow(tx *db.Tx, accID, txID int64, logType string, delta int64, occurredOn, remark, catName, catIcon, stamp string) error {
	var accType string
	if err := tx.QueryRow("select type from accounts where id=?", accID).Scan(&accType); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil
		}
		return err
	}
	if accounts.Debt(accType) && logType != "adjustment" {
		delta = -delta
	}
	_, err := tx.Exec(
		`insert into account_logs(account_id,transaction_id,type,delta_cents,occurred_on,remark,category_name,category_icon,created_at) values(?,?,?,?,?,?,?,?,?)`,
		accID, txID, logType, delta, occurredOn, remark, catName, catIcon, stamp,
	)
	return err
}

func recalcAccountBalances(tx *db.Tx, touched map[int64]bool) error {
	for accID := range touched {
		if _, err := tx.Exec(
			`update accounts set balance_cents=initial_balance_cents+coalesce((select sum(delta_cents) from account_logs where account_id=accounts.id),0) where id=?`,
			accID,
		); err != nil {
			return err
		}
	}
	return nil
}

func insertLocalTxHistory(tx *db.Tx, action string, before, after *ledger.Transaction, stamp string) error {
	if stamp == "" {
		stamp = time.Now().UTC().Format(time.RFC3339)
	}
	prev, err := json.Marshal(before)
	if err != nil {
		return err
	}
	next, err := json.Marshal(after)
	if err != nil {
		return err
	}
	var id int64
	if after != nil {
		id = after.ID
	} else if before != nil {
		id = before.ID
	}
	_, err = tx.Exec(
		`insert into transaction_history(transaction_id,action,before_json,after_json,recorded_at,expires_at,claims_digest) values(?,?,?,?,?,?,?)`,
		id, action, string(prev), string(next), stamp, "", "",
	)
	return err
}

func recordPushedConflictHistory(ctx context.Context, store *db.DB, localTxID int64, prev ledger.Transaction) error {
	return store.WithTx(ctx, func(tx *db.Tx) error {
		cur, err := loadLocalTx(tx, localTxID)
		if err != nil {
			return err
		}
		prevCopy := prev
		prevCopy.ID = localTxID
		return insertLocalTxHistory(tx, "update", &prevCopy, &cur, cur.UpdatedAt)
	})
}
