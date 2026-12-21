package ledger

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
)

func syncOperationHash(op syncOp) (string, error) {
	raw, err := json.Marshal(op)
	if err != nil {
		return "", err
	}
	sum := sha256.Sum256(raw)
	return hex.EncodeToString(sum[:]), nil
}

func claimSyncOperation(q db.Query, opID, requestHash, stamp string) (bool, error) {
	result, err := q.Exec(`insert into sync_operations(op_id,request_hash,result,created_at) values(?,?,?,?) on conflict (op_id) do nothing`, opID, requestHash, "", stamp)
	if err != nil {
		return false, err
	}
	rows, err := result.RowsAffected()
	return rows == 1, err
}

func loadSyncOperation(q db.Query, opID, requestHash string) (syncOpResult, bool, error) {
	var storedHash, raw string
	err := q.QueryRow("select request_hash,result from sync_operations where op_id=?", opID).Scan(&storedHash, &raw)
	if errors.Is(err, sql.ErrNoRows) {
		return syncOpResult{}, false, nil
	}
	if err != nil {
		return syncOpResult{}, false, err
	}
	if storedHash != requestHash {
		return syncOpResult{OpID: opID, Status: "conflict", Message: "操作 ID 已用于其他内容，请生成新的操作 ID"}, true, nil
	}
	var result syncOpResult
	if err = json.Unmarshal([]byte(raw), &result); err != nil || result.OpID != opID {
		return syncOpResult{}, false, errs.Internal("已保存的同步结果无效")
	}
	return result, true, nil
}

func saveSyncOperation(q db.Query, opID, requestHash string, result syncOpResult) error {
	raw, err := json.Marshal(result)
	if err != nil {
		return err
	}
	_, err = q.Exec("update sync_operations set request_hash=?,result=? where op_id=?", requestHash, string(raw), opID)
	return err
}
