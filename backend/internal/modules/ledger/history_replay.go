package ledger

import (
	"sky-ledger/internal/modules/ledger/importer"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

type historyRequest struct {
	VersionID     int64  `json:"version_id"`
	PreviewToken  string `json:"preview_token"`
	BaseUpdatedAt string `json:"base_updated_at"`
	Confirm       string `json:"confirm"`
}

func applyHistory(c *httpx.C, action string) (any, error) {
	b, err := httpx.Bind[historyRequest](c)
	if err != nil || b.Confirm != action || b.VersionID <= 0 || b.PreviewToken == "" || b.BaseUpdatedAt == "" {
		return nil, errs.BadRequest("请先预览交易，再确认此次操作")
	}
	stale := errs.Conflict("交易或历史版本已变化、已清除或已过期，请刷新后重新确认")
	// Share the import lock: neither alias lookups nor restorations of a
	// deleted id have a live row to lock. Serializes with batch restore too.
	if err = importer.LockImport(c.Q, false); err != nil {
		return nil, err
	}
	var live *Transaction
	var row historyRow
	if action == "rollback" {
		t, e := getForUpdate(c.Q, c.ID)
		if missingTransaction(e) {
			return nil, stale
		}
		if e != nil {
			return nil, e
		}
		live = &t
		row, err = db.One[historyRow](c.Q, "select * from transaction_history where transaction_id=? and id=?", c.ID, b.VersionID)
	} else {
		row, err = db.One[historyRow](c.Q, "select h.*"+latestDeleted+" and h.transaction_id=? and h.id=? and h.expires_at>?", c.ID, b.VersionID, c.Stamp())
	}
	if missingTransaction(err) {
		return nil, stale
	}
	if err != nil {
		return nil, err
	}
	event, err := row.event(c.BookID, live)
	if err != nil {
		return nil, err
	}
	if event.PreviewToken != b.PreviewToken || event.Before == nil {
		return nil, stale
	}
	target := *event.Before
	if live != nil {
		if !event.CanRollback || live.UpdatedAt != b.BaseUpdatedAt {
			return nil, stale
		}
		// Duplicate resolution is independent of historical financial fields.
		target.SuspectOfID = live.SuspectOfID
	} else {
		if target.UpdatedAt != b.BaseUpdatedAt {
			return nil, stale
		}
		if action == "purge" {
			if _, err = c.Q.Exec("delete from transaction_history where transaction_id=?", c.ID); err != nil {
				return nil, err
			}
			return httpx.OK()
		}
		if !event.CanRestore {
			return nil, errs.Conflict("已合并或已撤销的交易不能单独恢复")
		}
		if err = restoreHistoryClaims(c.Q, target, row.ClaimsDigest); err != nil {
			return nil, err
		}
	}
	if err = checkHistoryKeys(c.Q, target); err != nil {
		return nil, err
	}
	if err = validateHistoryRefs(c.Q, target); err != nil {
		return nil, err
	}
	var editID int64
	if live != nil {
		editID = live.ID
	}
	return writeVersion(c, editID, target.Input, b.BaseUpdatedAt, &target)
}

func validateHistoryRefs(q db.Query, t Transaction) error {
	for _, ref := range []*int64{&t.AccountID, t.ToAccountID} {
		if ref == nil {
			continue
		}
		var available bool
		if e := q.QueryRow("select exists(select 1 from accounts where id=? and is_archived=0)", *ref).Scan(&available); e != nil {
			return e
		}
		if !available {
			return errs.Conflict("历史账户已被删除或归档，请先恢复账户")
		}
	}
	if t.CategoryID != nil {
		var valid bool
		if e := q.QueryRow("select exists(select 1 from categories where id=? and type=?)", *t.CategoryID, t.Type).Scan(&valid); e != nil {
			return e
		}
		if !valid {
			return errs.Conflict("历史分类已失效，无法应用该版本")
		}
	}
	for _, ref := range []*int64{t.RefundOfID, t.SuspectOfID} {
		if ref == nil {
			continue
		}
		row, err := getForUpdate(q, *ref)
		if missingTransaction(err) {
			return errs.Conflict("关联交易已删除，请先恢复原交易")
		}
		if err != nil {
			return err
		}
		if ref == t.SuspectOfID && row.SuspectOfID != nil {
			return errs.Conflict("疑似重复关系已变化")
		}
	}
	return nil
}
