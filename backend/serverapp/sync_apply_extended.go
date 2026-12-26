package serverapp

import (
	"encoding/json"
	"fmt"
	"strings"

	"sky-ledger/internal/modules/budgets"
	"sky-ledger/internal/modules/inventory"
	"sky-ledger/internal/modules/ledger"
	"sky-ledger/internal/modules/liabilities"
	"sky-ledger/internal/modules/sync"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/httpx"
)

func findLocalByEntity(tx *db.Tx, st *localSyncState, table, entityType string, remoteID int64, uid string) int64 {
	if uid = strings.TrimSpace(uid); uid != "" {
		var id int64
		if err := tx.QueryRow("select id from "+table+" where sync_uid=?", uid).Scan(&id); err == nil && id > 0 {
			return id
		}
	}
	if id, ok := st.IDMap.localID(entityType, remoteID); ok {
		var exists int64
		if err := tx.QueryRow("select id from "+table+" where id=?", id).Scan(&exists); err == nil && exists > 0 {
			return exists
		}
	}
	return 0
}

func applyRemoteExtendedChange(tx *db.Tx, st *localSyncState, ch sync.ChangeItem) (bool, error) {
	switch ch.EntityType {
	case "recurring_rules":
		return true, applyRemoteLibrary(tx, st, "recurring", "recurring_rules", ch)
	case "templates":
		return true, applyRemoteLibrary(tx, st, "templates", "templates", ch)
	case "category_rules":
		return true, applyRemoteCategoryRule(tx, st, ch)
	case "savings_goals":
		return true, applyRemoteSavingsGoal(tx, st, ch)
	case "liabilities":
		return true, applyRemoteLiabilityPlan(tx, st, ch)
	case "lendings":
		return true, applyRemoteLending(tx, st, ch)
	case "card_settings":
		return true, applyRemoteCardSettings(tx, st, ch)
	case "inventory_items":
		return true, applyRemoteInventoryItem(tx, st, ch)
	case "share_plans":
		return true, applyRemoteSharePlan(tx, st, ch)
	default:
		return false, nil
	}
}

func applyRemoteLibrary(tx *db.Tx, st *localSyncState, table, entityType string, ch sync.ChangeItem) error {
	localID := findLocalByEntity(tx, st, table, entityType, ch.EntityID, ch.ClientKey)
	if ch.Op == "delete" {
		if localID > 0 {
			if _, err := tx.Exec("delete from "+table+" where id=?", localID); err != nil {
				return err
			}
			st.IDMap.unbindLocal(entityType, localID)
		}
		return nil
	}
	var p httpx.Patch
	if err := json.Unmarshal(ch.Payload, &p); err != nil || p == nil {
		return err
	}
	uid := strings.TrimSpace(ch.ClientKey)
	if uid == "" {
		var u string
		if p.Decode("sync_uid", &u) == nil {
			uid = strings.TrimSpace(u)
		}
	}
	delete(p, "id")
	delete(p, "sync_uid")
	if rid := patchID(p, "account_id"); rid > 0 {
		if lid, ok := st.IDMap.localID("accounts", rid); ok {
			_ = p.Set("account_id", lid)
		}
	}
	if rid := patchID(p, "to_account_id"); rid > 0 {
		if lid, ok := st.IDMap.localID("accounts", rid); ok {
			_ = p.Set("to_account_id", lid)
		}
	}
	if rid := patchID(p, "category_id"); rid > 0 {
		if lid, ok := st.IDMap.localID("categories", rid); ok {
			_ = p.Set("category_id", lid)
		}
	}
	raw, err := json.Marshal(p)
	if err != nil {
		return err
	}
	if localID > 0 {
		if _, err := tx.Exec("update "+table+" set body=?,sync_uid=case when ?<>'' then ? else sync_uid end where id=?", string(raw), uid, uid, localID); err != nil {
			return err
		}
	} else {
		localID, err = db.Insert(tx, "insert into "+table+"(body,sync_uid) values(?,?)", string(raw), uid)
		if err != nil {
			return err
		}
	}
	st.IDMap.bind(entityType, localID, ch.EntityID)
	return nil
}

func applyRemoteCategoryRule(tx *db.Tx, st *localSyncState, ch sync.ChangeItem) error {
	localID := findLocalByEntity(tx, st, "category_rules", "category_rules", ch.EntityID, ch.ClientKey)
	if ch.Op == "delete" {
		if localID > 0 {
			if _, err := tx.Exec("delete from category_rules where id=?", localID); err != nil {
				return err
			}
			st.IDMap.unbindLocal("category_rules", localID)
		}
		return nil
	}
	var p ledger.CategoryRule
	if err := json.Unmarshal(ch.Payload, &p); err != nil {
		return err
	}
	catID, ok := st.IDMap.localID("categories", p.CategoryID)
	if !ok {
		return fmt.Errorf("拉取分类规则失败：缺少本地分类映射 categories#%d", p.CategoryID)
	}
	uid := strings.TrimSpace(ch.ClientKey)
	if uid == "" {
		uid = strings.TrimSpace(p.SyncUID)
	}
	enabled := int64(0)
	if p.Enabled {
		enabled = 1
	}
	updatedAt := p.UpdatedAt
	if updatedAt == "" {
		updatedAt = ch.UpdatedAt
	}
	if localID > 0 {
		if _, err := tx.Exec(
			`update category_rules set field=?,mode=?,pattern=?,type=?,category_id=?,priority=?,enabled=?,updated_at=?,sync_uid=case when ?<>'' then ? else sync_uid end where id=?`,
			p.Field, p.Mode, p.Pattern, p.Type, catID, p.Priority, enabled, updatedAt, uid, uid, localID,
		); err != nil {
			return err
		}
	} else {
		var err error
		localID, err = db.Insert(
			tx,
			`insert into category_rules(field,mode,pattern,type,category_id,priority,enabled,updated_at,sync_uid) values(?,?,?,?,?,?,?,?,?)`,
			p.Field, p.Mode, p.Pattern, p.Type, catID, p.Priority, enabled, updatedAt, uid,
		)
		if err != nil {
			return err
		}
	}
	st.IDMap.bind("category_rules", localID, ch.EntityID)
	return nil
}

func applyRemoteSavingsGoal(tx *db.Tx, st *localSyncState, ch sync.ChangeItem) error {
	localID := findLocalByEntity(tx, st, "savings_goals", "savings_goals", ch.EntityID, ch.ClientKey)
	if ch.Op == "delete" {
		if localID > 0 {
			if _, err := tx.Exec("delete from savings_entries where goal_id=?", localID); err != nil {
				return err
			}
			if _, err := tx.Exec("delete from savings_goals where id=?", localID); err != nil {
				return err
			}
			st.IDMap.unbindLocal("savings_goals", localID)
		}
		return nil
	}
	var p budgets.SavingsGoalSync
	if err := json.Unmarshal(ch.Payload, &p); err != nil {
		return err
	}
	uid := strings.TrimSpace(ch.ClientKey)
	if uid == "" {
		uid = strings.TrimSpace(p.SyncUID)
	}
	if localID == 0 && p.ClientKey != "" {
		_ = tx.QueryRow("select id from savings_goals where client_key=?", p.ClientKey).Scan(&localID)
	}
	ver := max(int64(1), p.Version)
	if localID > 0 {
		if _, err := tx.Exec(
			`update savings_goals set name=?,target_cents=?,due_on=?,version=?,sync_uid=case when ?<>'' then ? else sync_uid end where id=?`,
			p.Name, p.TargetCents, p.DueOn, ver, uid, uid, localID,
		); err != nil {
			return err
		}
	} else {
		var err error
		localID, err = db.Insert(
			tx,
			`insert into savings_goals(client_key,name,target_cents,due_on,version,sync_uid) values(?,?,?,?,?,?)`,
			p.ClientKey, p.Name, p.TargetCents, p.DueOn, ver, uid,
		)
		if err != nil {
			return err
		}
	}
	for _, e := range p.Entries {
		revoked := int64(0)
		if e.Revoked {
			revoked = 1
		}
		if _, err := tx.Exec(
			`insert into savings_entries(goal_id,client_key,amount_cents,occurred_on,note,revoked) values(?,?,?,?,?,?)
			 on conflict(client_key) do update set amount_cents=excluded.amount_cents,occurred_on=excluded.occurred_on,note=excluded.note,revoked=excluded.revoked`,
			localID, e.ClientKey, e.AmountCents, e.OccurredOn, e.Note, revoked,
		); err != nil {
			return err
		}
	}
	st.IDMap.bind("savings_goals", localID, ch.EntityID)
	return nil
}

func applyRemoteLiabilityPlan(tx *db.Tx, st *localSyncState, ch sync.ChangeItem) error {
	localID := findLocalByEntity(tx, st, "plans", "liabilities", ch.EntityID, ch.ClientKey)
	if ch.Op == "delete" {
		if localID > 0 {
			if _, err := tx.Exec("delete from plans where id=?", localID); err != nil {
				return err
			}
			st.IDMap.unbindLocal("liabilities", localID)
		}
		return nil
	}
	var p liabilities.Plan
	if err := json.Unmarshal(ch.Payload, &p); err != nil {
		return err
	}
	var accID *int64
	if p.AccountID != nil && *p.AccountID > 0 {
		if lid, ok := st.IDMap.localID("accounts", *p.AccountID); ok {
			accID = &lid
		}
	}
	uid := strings.TrimSpace(ch.ClientKey)
	if uid == "" {
		uid = strings.TrimSpace(p.SyncUID)
	}
	if localID > 0 {
		if _, err := tx.Exec(
			`update plans set name=?,account_id=?,total_cents=?,remaining_cents=?,installment_cents=?,total_periods=?,paid_periods=?,due_day=?,next_due_date=?,status=?,note=?,sync_uid=case when ?<>'' then ? else sync_uid end where id=?`,
			p.Name, accID, p.TotalCents, p.RemainingCents, p.InstallmentCents, p.TotalPeriods, p.PaidPeriods, p.DueDay, p.NextDueDate, p.Status, p.Note, uid, uid, localID,
		); err != nil {
			return err
		}
	} else {
		var err error
		localID, err = db.Insert(
			tx,
			`insert into plans(name,account_id,total_cents,remaining_cents,installment_cents,total_periods,paid_periods,due_day,next_due_date,status,note,sync_uid) values(?,?,?,?,?,?,?,?,?,?,?,?)`,
			p.Name, accID, p.TotalCents, p.RemainingCents, p.InstallmentCents, p.TotalPeriods, p.PaidPeriods, p.DueDay, p.NextDueDate, p.Status, p.Note, uid,
		)
		if err != nil {
			return err
		}
	}
	st.IDMap.bind("liabilities", localID, ch.EntityID)
	return nil
}

func applyRemoteLending(tx *db.Tx, st *localSyncState, ch sync.ChangeItem) error {
	localID := findLocalByEntity(tx, st, "lendings", "lendings", ch.EntityID, ch.ClientKey)
	if ch.Op == "delete" {
		if localID > 0 {
			if _, err := tx.Exec("delete from lendings where id=?", localID); err != nil {
				return err
			}
			st.IDMap.unbindLocal("lendings", localID)
		}
		return nil
	}
	var p liabilities.Lending
	if err := json.Unmarshal(ch.Payload, &p); err != nil {
		return err
	}
	uid := strings.TrimSpace(ch.ClientKey)
	if uid == "" {
		uid = strings.TrimSpace(p.SyncUID)
	}
	if localID > 0 {
		if _, err := tx.Exec(
			`update lendings set direction=?,counterparty=?,principal_cents=?,remaining_cents=?,due_date=?,status=?,note=?,sync_uid=case when ?<>'' then ? else sync_uid end where id=?`,
			p.Direction, p.Counterparty, p.PrincipalCents, p.RemainingCents, p.DueDate, p.Status, p.Note, uid, uid, localID,
		); err != nil {
			return err
		}
	} else {
		var err error
		localID, err = db.Insert(
			tx,
			`insert into lendings(direction,counterparty,principal_cents,remaining_cents,due_date,status,note,sync_uid) values(?,?,?,?,?,?,?,?)`,
			p.Direction, p.Counterparty, p.PrincipalCents, p.RemainingCents, p.DueDate, p.Status, p.Note, uid,
		)
		if err != nil {
			return err
		}
	}
	st.IDMap.bind("lendings", localID, ch.EntityID)
	return nil
}

func applyRemoteCardSettings(tx *db.Tx, st *localSyncState, ch sync.ChangeItem) error {
	localID := findLocalByEntity(tx, st, "card_settings", "card_settings", ch.EntityID, ch.ClientKey)
	if ch.Op == "delete" {
		if localID > 0 {
			if _, err := tx.Exec("delete from card_settings where id=?", localID); err != nil {
				return err
			}
			st.IDMap.unbindLocal("card_settings", localID)
		}
		return nil
	}
	var p liabilities.CardSettingsSync
	if err := json.Unmarshal(ch.Payload, &p); err != nil {
		return err
	}
	accID, ok := st.IDMap.localID("accounts", p.AccountID)
	if !ok {
		return fmt.Errorf("拉取信用卡设置失败：缺少本地账户映射 accounts#%d", p.AccountID)
	}
	uid := strings.TrimSpace(ch.ClientKey)
	if uid == "" {
		uid = strings.TrimSpace(p.SyncUID)
	}
	ver := max(int64(1), p.Version)
	if _, err := tx.Exec(
		`insert into card_settings(id,statement_day,due_day,minimum_bps,minimum_floor_cents,opening_cents,manual_minimum_cents,manual_statement_on,version,sync_uid)
		 values(?,?,?,?,?,?,?,?,?,?)
		 on conflict(id) do update set statement_day=excluded.statement_day,due_day=excluded.due_day,
		 minimum_bps=excluded.minimum_bps,minimum_floor_cents=excluded.minimum_floor_cents,
		 opening_cents=excluded.opening_cents,manual_minimum_cents=excluded.manual_minimum_cents,
		 manual_statement_on=excluded.manual_statement_on,version=excluded.version,
		 sync_uid=case when excluded.sync_uid<>'' then excluded.sync_uid else card_settings.sync_uid end`,
		accID, p.StatementDay, p.DueDay, p.MinimumBPS, p.MinimumFloorCents,
		p.OpeningCents, p.ManualMinimumCents, p.ManualStatementOn, ver, uid,
	); err != nil {
		return err
	}
	st.IDMap.bind("card_settings", accID, ch.EntityID)
	return nil
}

func applyRemoteInventoryItem(tx *db.Tx, st *localSyncState, ch sync.ChangeItem) error {
	localID := findLocalByEntity(tx, st, "inventory_items", "inventory_items", ch.EntityID, ch.ClientKey)
	if ch.Op == "delete" {
		if localID > 0 {
			if _, err := tx.Exec("delete from inventory_items where id=?", localID); err != nil {
				return err
			}
			st.IDMap.unbindLocal("inventory_items", localID)
		}
		return nil
	}
	var p inventory.Item
	if err := json.Unmarshal(ch.Payload, &p); err != nil {
		return err
	}
	uid := strings.TrimSpace(ch.ClientKey)
	if uid == "" {
		uid = strings.TrimSpace(p.SyncUID)
	}
	med, restock := int64(0), int64(0)
	if p.IsMedicine {
		med = 1
	}
	if p.NeedsRestock {
		restock = 1
	}
	if localID > 0 {
		if _, err := tx.Exec(
			`update inventory_items set name=?,category=?,is_medicine=?,barcode=?,unit=?,needs_restock=?,snoozed_until=?,note=?,sync_uid=case when ?<>'' then ? else sync_uid end where id=?`,
			p.Name, p.Category, med, p.Barcode, p.Unit, restock, p.SnoozedUntil, p.Note, uid, uid, localID,
		); err != nil {
			return err
		}
	} else {
		var err error
		localID, err = db.Insert(
			tx,
			`insert into inventory_items(name,category,is_medicine,barcode,unit,needs_restock,snoozed_until,note,sync_uid) values(?,?,?,?,?,?,?,?,?)`,
			p.Name, p.Category, med, p.Barcode, p.Unit, restock, p.SnoozedUntil, p.Note, uid,
		)
		if err != nil {
			return err
		}
	}
	st.IDMap.bind("inventory_items", localID, ch.EntityID)
	return nil
}

func applyRemoteSharePlan(tx *db.Tx, st *localSyncState, ch sync.ChangeItem) error {
	localID := findLocalByEntity(tx, st, "share_plans", "share_plans", ch.EntityID, ch.ClientKey)
	if ch.Op == "delete" {
		if localID > 0 {
			if _, err := tx.Exec("delete from share_plans where id=?", localID); err != nil {
				return err
			}
			st.IDMap.unbindLocal("share_plans", localID)
		}
		return nil
	}
	var p ledger.SharePlanSyncRow
	if err := json.Unmarshal(ch.Payload, &p); err != nil {
		return err
	}
	txID, ok := st.IDMap.localID("transactions", p.TransactionID)
	if !ok {
		return fmt.Errorf("拉取分摊计划失败：缺少本地交易映射 transactions#%d", p.TransactionID)
	}
	uid := strings.TrimSpace(ch.ClientKey)
	if uid == "" {
		uid = strings.TrimSpace(p.SyncUID)
	}
	if _, err := tx.Exec(
		`insert into share_plans(transaction_id,mode,basis_cents,expected_cents,participants_json,sync_uid)
		 values(?,?,?,?,?,?)
		 on conflict(transaction_id) do update set mode=excluded.mode,basis_cents=excluded.basis_cents,
		 expected_cents=excluded.expected_cents,participants_json=excluded.participants_json,
		 sync_uid=case when excluded.sync_uid<>'' then excluded.sync_uid else share_plans.sync_uid end`,
		txID, p.Mode, p.BasisCents, p.ExpectedCents, p.ParticipantsJSON, uid,
	); err != nil {
		return err
	}
	if err := tx.QueryRow("select id from share_plans where transaction_id=?", txID).Scan(&localID); err != nil {
		return err
	}
	st.IDMap.bind("share_plans", localID, ch.EntityID)
	return nil
}
