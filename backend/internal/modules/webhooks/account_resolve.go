package webhooks

import (
	"database/sql"
	"strings"

	"sky-ledger/internal/modules/ledger"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

func extractBearer(c *httpx.C) string {
	if h := strings.TrimSpace(c.GetHeader("Authorization")); h != "" {
		if tok, ok := strings.CutPrefix(h, "Bearer "); ok {
			return strings.TrimSpace(tok)
		}
	}
	if h := strings.TrimSpace(c.GetHeader("X-Webhook-Token")); h != "" {
		return h
	}
	return ""
}

func checkAccount(q db.Query, id int64, name string) error {
	if id <= 0 {
		return errs.BadRequest("账户 ID 必须为正整数")
	}
	var actual string
	err := q.QueryRow("select name from accounts where id=? and is_archived=0", id).Scan(&actual)
	if err == sql.ErrNoRows {
		return errs.BadRequest("指定的账户不存在或已归档")
	}
	if err == nil && name != "" && actual != name {
		return errs.BadRequest("账户名称与账户 ID 不匹配")
	}
	return err
}

func (in QuickRecordInput) explicitAccount(q db.Query) (int64, error) {
	if in.ToAccountID != nil {
		if err := checkAccount(q, *in.ToAccountID, ""); err != nil {
			return 0, err
		}
	}
	name := strings.TrimSpace(in.AccountName)
	if in.AccountID != nil {
		return *in.AccountID, checkAccount(q, *in.AccountID, name)
	}
	if name == "" {
		return 0, nil
	}
	var id, count int64
	if err := q.QueryRow("select coalesce(min(id),0),count(*) from accounts where name=? and is_archived=0", name).Scan(&id, &count); err != nil {
		return 0, err
	}
	switch count {
	case 0:
		return 0, errs.BadRequest("指定的账户名称不存在或账户已归档")
	case 1:
		return id, nil
	default:
		return 0, errs.BadRequest("存在多个同名账户，请指定账户 ID")
	}
}

func fallbackAccount(q db.Query, suggestedID *int64, defaultID int64) (int64, error) {
	id := defaultID
	if suggestedID != nil && *suggestedID > 0 {
		id = *suggestedID
	}
	if id > 0 {
		err := q.QueryRow("select id from accounts where id=? and is_archived=0", id).Scan(&id)
		if err == sql.ErrNoRows {
			return 0, errs.BadRequest("推荐账户或默认账户不存在或已归档")
		}
		return id, err
	}
	err := q.QueryRow("select id from accounts where is_archived=0 order by sort_order,id limit 1").Scan(&id)
	if err == sql.ErrNoRows {
		return 0, errs.BadRequest("请先创建一个可用账户")
	}
	return id, err
}

// Lock both sides in ledger order before candidate rechecks the account names
// and availability. Text preflight leaves the source unresolved until parsing.
func (in QuickRecordInput) lockAccounts(q db.Query, id int64, suggestedID *int64, defaultID int64) (int64, error) {
	if !db.IsPostgres(q) {
		return id, nil
	}
	if id == 0 {
		var err error
		if id, err = fallbackAccount(q, suggestedID, defaultID); err != nil {
			return 0, err
		}
	}
	err := ledger.LockPostingAccounts(q, ledger.Input{AccountID: id, ToAccountID: in.ToAccountID}, nil)
	if appErr, ok := err.(*errs.AppError); ok && appErr.Status == 404 {
		return 0, errs.BadRequest("指定的账户不存在或已归档")
	}
	return id, err
}

func resolveCategoryID(q db.Query, typ string, explicitID *int64, name string) *int64 {
	if typ == "transfer" {
		return nil
	}
	if explicitID != nil && *explicitID > 0 {
		return explicitID
	}
	if trimmed := strings.TrimSpace(name); trimmed != "" {
		var id int64
		if err := q.QueryRow("select id from categories where type=? and name=? order by id limit 1", typ, trimmed).Scan(&id); err == nil {
			return &id
		}
	}
	return nil
}
