package sync

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"strings"

	"sky-ledger/internal/modules/ledger"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

const pushOpPrefix = "v2:"

func push(c *httpx.C) (any, error) {
	req, err := httpx.Bind[PushRequest](c)
	if err != nil {
		return nil, err
	}
	if len(req.Operations) > maxPushOps {
		return nil, errs.BadRequest("单次同步最多 100 条操作")
	}
	epoch, err := db.SyncEpoch(c.Q)
	if err != nil {
		return nil, err
	}
	if strings.TrimSpace(req.BookEpoch) != epoch {
		return nil, resetRequiredErr()
	}
	deviceID, err := ledger.ValidateSyncKey(req.DeviceID)
	if err != nil {
		return nil, err
	}
	seen := make(map[string]struct{}, len(req.Operations))
	for _, op := range req.Operations {
		if k := strings.TrimSpace(op.OpID); k != "" {
			if _, err := ledger.ValidateSyncKey(k); err != nil {
				return nil, err
			}
			if _, dup := seen[k]; dup {
				return nil, errs.BadRequest("同步请求包含重复的操作 ID")
			}
			seen[k] = struct{}{}
		}
	}
	if c.Context != nil {
		c.Set("sync.actor_device_id", deviceID)
	}
	results := make([]PushOpResult, 0, len(req.Operations))
	for _, op := range req.Operations {
		op.OpID = strings.TrimSpace(op.OpID)
		if op.OpID == "" {
			results = append(results, PushOpResult{OpID: op.OpID, EntityType: op.EntityType, Status: "error", Message: "缺少操作 ID"})
			continue
		}
		requestHash, err := pushOpHash(op)
		if err != nil {
			return nil, err
		}
		storageKey := pushOpPrefix + op.OpID
		claimed, err := claimPushOp(c.Q, storageKey, requestHash, c.Stamp())
		if err != nil {
			return nil, err
		}
		if !claimed {
			stored, found, err := loadPushOp(c.Q, storageKey, op.OpID, requestHash)
			if err != nil {
				return nil, err
			}
			if found {
				results = append(results, stored)
				continue
			}
			return nil, errs.Internal("同步操作状态丢失")
		}
		if _, err := c.Q.Exec("savepoint sync_op"); err != nil {
			return nil, err
		}
		res := applyPushOp(c, op)
		if res.Status == "error" || res.Status == "conflict" {
			_, _ = c.Q.Exec("rollback to sync_op")
		}
		_, _ = c.Q.Exec("release sync_op")
		if err := savePushOp(c.Q, storageKey, requestHash, res); err != nil {
			return nil, err
		}
		results = append(results, res)
	}
	for _, r := range results {
		if r.Status == "applied" || r.Status == "duplicate_ignored" {
			if c.Context != nil {
				c.Set("auth.syncApplied", true)
			}
			break
		}
	}
	latestSeq, err := db.LatestSyncSeq(c.Q)
	if err != nil {
		return nil, err
	}
	return PushResponse{
		BookEpoch: epoch,
		LatestSeq: latestSeq,
		Results:   results,
	}, nil
}

func pushOpHash(op PushOp) (string, error) {
	raw, err := json.Marshal(op)
	if err != nil {
		return "", err
	}
	sum := sha256.Sum256(raw)
	return hex.EncodeToString(sum[:]), nil
}

func claimPushOp(q db.Query, key, requestHash, stamp string) (bool, error) {
	res, err := q.Exec(`insert into sync_operations(op_id,request_hash,result,created_at) values(?,?,?,?) on conflict (op_id) do nothing`, key, requestHash, "", stamp)
	if err != nil {
		return false, err
	}
	n, err := res.RowsAffected()
	return n == 1, err
}

func loadPushOp(q db.Query, key, opID, requestHash string) (PushOpResult, bool, error) {
	var storedHash, raw string
	err := q.QueryRow("select request_hash,result from sync_operations where op_id=?", key).Scan(&storedHash, &raw)
	if errors.Is(err, sql.ErrNoRows) {
		return PushOpResult{}, false, nil
	}
	if err != nil {
		return PushOpResult{}, false, err
	}
	if storedHash != requestHash {
		return PushOpResult{OpID: opID, Status: "conflict", Message: "操作 ID 已用于其他内容，请生成新的操作 ID"}, true, nil
	}
	var res PushOpResult
	if err = json.Unmarshal([]byte(raw), &res); err != nil || res.OpID != opID {
		return PushOpResult{}, false, errs.Internal("已保存的同步结果无效")
	}
	return res, true, nil
}

func savePushOp(q db.Query, key, requestHash string, res PushOpResult) error {
	raw, err := json.Marshal(res)
	if err != nil {
		return err
	}
	_, err = q.Exec("update sync_operations set request_hash=?,result=? where op_id=?", requestHash, string(raw), key)
	return err
}
