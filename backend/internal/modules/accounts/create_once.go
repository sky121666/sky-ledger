package accounts

import (
	"crypto/sha512"
	"encoding/json"
	"fmt"
	"unicode/utf8"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

type accountReceipt struct {
	AccountID int64  `json:"account_id"`
	Hash      string `json:"request_hash"`
	Deleted   bool   `json:"deleted,omitempty"`
}

const accountKeyPrefix = "account:create:"

// Keep a tombstone: restoring onto another database may reuse a deleted ID.
func retireAccountReceipt(q db.Query, id int64) error {
	match := "json_extract(response,'$.account_id')=?"
	var target any = id
	if db.IsPostgres(q) {
		match = "response::json->>'account_id'=?"
		target = fmt.Sprint(id)
	}
	_, err := q.Exec("update requests set response=? where key like ? and length(key)=? and "+match,
		`{"deleted":true}`, accountKeyPrefix+"%", len(accountKeyPrefix)+sha512.Size*2, target)
	return err
}

func createOnce(q db.Query, b httpx.Patch, fields, key string) (int64, bool, error) {
	if len(key) > 256 || utf8.RuneCountInString(key) > 128 {
		return 0, false, errs.BadRequest("幂等键过长（最多 128 字符）")
	}
	// The prefix plus 128 hex digits cannot collide with a transaction key
	// (max 128 characters). The receipt follows the ledger through backups.
	key = fmt.Sprintf("%s%x", accountKeyPrefix, sha512.Sum512([]byte(key)))
	raw, err := json.Marshal(b)
	if err != nil {
		return 0, false, err
	}
	hash := fmt.Sprintf("%x", sha512.Sum512_256(raw))
	// Reserve before creating. Concurrent writers wait on the unique key, and
	// the route transaction rolls back both writes on any validation failure.
	res, err := q.Exec("insert into requests(key,response) values(?,?) on conflict (key) do nothing", key, "{}")
	if err != nil {
		return 0, false, err
	}
	n, err := res.RowsAffected()
	if err != nil {
		return 0, false, err
	}
	if n == 0 {
		var stored string
		if err = q.QueryRow("select response from requests where key=?", key).Scan(&stored); err != nil {
			return 0, false, err
		}
		var receipt accountReceipt
		if json.Unmarshal([]byte(stored), &receipt) != nil {
			return 0, false, errs.Conflict("建账记录无效，请先核对账户")
		}
		if receipt.Deleted {
			return 0, false, errs.Conflict("本次建账创建的账户已删除，请前往账户页核对")
		}
		if receipt.AccountID <= 0 || receipt.Hash != hash {
			return 0, false, errs.Conflict("本次建账已提交过其他内容，请先核对账户")
		}
		var exists bool
		if err = q.QueryRow("select exists(select 1 from accounts where id=?)", receipt.AccountID).Scan(&exists); err != nil {
			return 0, false, err
		}
		if !exists {
			return 0, false, errs.Conflict("本次建账创建的账户已删除，请前往账户页核对")
		}
		return receipt.AccountID, false, nil
	}
	id, err := b.Save(q, "accounts", 0, fields)
	if err != nil {
		return 0, false, err
	}
	receipt, err := json.Marshal(accountReceipt{AccountID: id, Hash: hash})
	if err != nil {
		return 0, false, err
	}
	_, err = q.Exec("update requests set response=? where key=?", string(receipt), key)
	return id, true, err
}
