package ledger

import (
	"slices"
	"sort"
	"strings"

	"sky-ledger/internal/modules/accounts"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"

	"github.com/gin-gonic/gin"
)

func normalizeTagList(in []string) []string {
	out := make([]string, 0, len(in))
	seen := make(map[string]struct{}, len(in))
	for _, raw := range in {
		tag := strings.TrimSpace(raw)
		if tag == "" {
			continue
		}
		if _, ok := seen[tag]; ok {
			continue
		}
		seen[tag] = struct{}{}
		out = append(out, tag)
	}
	return out
}

func mergeBatchTags(base Tags, addTags, removeTags []string) Tags {
	removeSet := make(map[string]struct{}, len(removeTags))
	for _, t := range removeTags {
		removeSet[t] = struct{}{}
	}
	out := make(Tags, 0, len(base)+len(addTags))
	for _, t := range base {
		if _, drop := removeSet[t]; drop {
			continue
		}
		if !slices.Contains(out, t) {
			out = append(out, t)
		}
	}
	for _, t := range addTags {
		if _, drop := removeSet[t]; drop {
			continue
		}
		if !slices.Contains(out, t) {
			out = append(out, t)
		}
	}
	return out
}

func batchUpdate(c *httpx.C) (any, error) {
	req, err := httpx.Bind[batchUpdateRequest](c)
	if err != nil {
		return nil, err
	}
	if len(req.IDs) == 0 || len(req.IDs) > 200 {
		return nil, errs.BadRequest("单次批量编辑请选择 1 至 200 笔交易")
	}
	if req.CategoryID != nil && req.ClearCategory {
		return nil, errs.BadRequest("不能同时指定分类与清空分类")
	}
	addTags := normalizeTagList(req.AddTags)
	removeTags := normalizeTagList(req.RemoveTags)
	hasChange := req.AccountID != nil || req.CategoryID != nil || req.ClearCategory || len(addTags) > 0 || len(removeTags) > 0 || req.ExcludeFromStats != nil
	if !hasChange {
		return nil, errs.BadRequest("请至少选择一项要修改的内容")
	}
	if req.AccountID != nil && *req.AccountID <= 0 {
		return nil, errs.Invalid()
	}
	var targetCatType string
	if req.CategoryID != nil {
		if *req.CategoryID <= 0 {
			return nil, errs.Invalid()
		}
		if err = c.Q.QueryRow("select type from categories where id=?", *req.CategoryID).Scan(&targetCatType); err != nil {
			return nil, errs.BadRequest("所选分类不存在")
		}
	}
	if req.AccountID != nil {
		if _, err = accounts.Get(c.Q, *req.AccountID); err != nil {
			return nil, errs.BadRequest("所选账户不存在")
		}
	}

	sortedIDs := make([]int64, len(req.IDs))
	copy(sortedIDs, req.IDs)
	sort.Slice(sortedIDs, func(i, j int) bool { return sortedIDs[i] < sortedIDs[j] })
	deduped := sortedIDs[:0]
	for i, id := range sortedIDs {
		if id <= 0 {
			return nil, errs.Invalid()
		}
		if i > 0 && id == sortedIDs[i-1] {
			continue
		}
		deduped = append(deduped, id)
	}

	txs := make([]Transaction, 0, len(deduped))
	lockIDs := make([]int64, 0, len(deduped)*2+1)
	if req.AccountID != nil {
		lockIDs = append(lockIDs, *req.AccountID)
	}
	var firstType string
	for _, id := range deduped {
		t, err := getForUpdate(c.Q, id)
		if err != nil {
			return nil, err
		}
		if req.AccountID != nil && t.Type == "transfer" && t.ToAccountID != nil && *req.AccountID == *t.ToAccountID {
			return nil, errs.BadRequest("批量修改的账户与转账转入账户冲突")
		}
		if req.CategoryID != nil || req.ClearCategory {
			if t.Type == "transfer" || t.RefundOfID != nil {
				return nil, errs.BadRequest("转账与退款/报销记录不支持批量修改或清空分类")
			}
			if firstType == "" {
				firstType = t.Type
			} else if t.Type != firstType {
				return nil, errs.BadRequest("批量修改或清空分类不支持混合交易类型")
			}
			if req.CategoryID != nil && targetCatType != t.Type {
				return nil, errs.BadRequest("所选交易类型与目标分类不一致")
			}
		}
		txs = append(txs, t)
		lockIDs = append(lockIDs, t.AccountID)
		if t.ToAccountID != nil {
			lockIDs = append(lockIDs, *t.ToAccountID)
		}
	}
	if err = accounts.LockMany(c.Q, lockIDs...); err != nil {
		return nil, err
	}

	accountChanged := false
	for _, t := range txs {
		in := t.Input
		catChanged := false
		accChanged := false
		if req.AccountID != nil && *req.AccountID != t.AccountID {
			in.AccountID = *req.AccountID
			accChanged = true
			accountChanged = true
		}
		if req.CategoryID != nil {
			if in.CategoryID == nil || *in.CategoryID != *req.CategoryID {
				idCopy := *req.CategoryID
				in.CategoryID = &idCopy
				catChanged = true
			}
		} else if req.ClearCategory && in.CategoryID != nil {
			in.CategoryID = nil
			catChanged = true
		}
		if len(addTags) > 0 || len(removeTags) > 0 {
			in.Tags = mergeBatchTags(in.Tags, addTags, removeTags)
		}
		if req.ExcludeFromStats != nil {
			in.ExcludeFromStats = *req.ExcludeFromStats
		}
		if accChanged {
			if err = effect(c, t, true); err != nil {
				return nil, err
			}
		}
		updated, err := persist(c, t.ID, in, t.SuspectOfID, t.UpdatedAt)
		if err != nil {
			return nil, err
		}
		if accChanged {
			if err = effect(c, updated, false); err != nil {
				return nil, err
			}
		} else if catChanged {
			if _, err = c.Q.Exec("update account_logs set category_name=?,category_icon=? where transaction_id=?", updated.CategoryName, updated.CategoryIcon, updated.ID); err != nil {
				return nil, err
			}
		}
	}
	if accountChanged {
		if err = validateDebt(c.Q); err != nil {
			return nil, err
		}
	}
	return gin.H{"updated": len(txs)}, nil
}
