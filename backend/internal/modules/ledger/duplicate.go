package ledger

import (
	"slices"
	"strings"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"

	"github.com/gin-gonic/gin"
)

func resolveDuplicate(c *httpx.C) (any, error) {
	req, err := httpx.Bind[resolveDupRequest](c)
	if err != nil {
		return nil, err
	}
	if !httpx.In(req.Action, "merge keep ignore_rule") {
		return nil, errs.Invalid()
	}
	preview, err := get(c.Q, c.ID)
	if err != nil {
		if req.Action == "merge" && missingTransaction(err) {
			return nil, errs.Conflict("待合并交易已不存在，请刷新后重试")
		}
		return nil, err
	}
	if req.Action == "ignore_rule" {
		if preview.SuspectOfID == nil {
			if rule, found, err := findMatchingRule(c.Q, preview); err != nil {
				return nil, err
			} else if found {
				return gin.H{"ok": true, "transaction": preview, "rule": rule}, nil
			}
			return nil, errs.BadRequest("该记录不是疑似重复项")
		}
		if *preview.SuspectOfID == preview.ID {
			return nil, errs.BadRequest("该记录不是疑似重复项")
		}
		return ignoreDuplicate(c, preview)
	}
	if preview.SuspectOfID == nil || *preview.SuspectOfID == preview.ID {
		if req.Action == "merge" {
			return nil, errs.Conflict("重复关系已变化，请刷新后重试")
		}
		return nil, errs.BadRequest("该记录不是疑似重复项")
	}
	if req.Action == "keep" {
		dup, err := getForUpdate(c.Q, c.ID)
		if err != nil {
			return nil, err
		}
		if dup.SuspectOfID == nil {
			return nil, errs.BadRequest("该记录不是疑似重复项")
		}
		tx, err := persist(c, dup.ID, dup.Input, nil, dup.UpdatedAt)
		return gin.H{"ok": true, "transaction": tx}, err
	}
	origID := *preview.SuspectOfID
	// Lock both rows strictly in ascending ID order to prevent PostgreSQL deadlocks.
	firstID, secondID := origID, c.ID
	if secondID < firstID {
		firstID, secondID = secondID, firstID
	}
	for _, id := range []int64{firstID, secondID} {
		if _, err = getForUpdate(c.Q, id); err != nil {
			if missingTransaction(err) {
				return nil, errs.Conflict("待合并交易已不存在，请刷新后重试")
			}
			return nil, err
		}
	}
	dup, err := get(c.Q, c.ID)
	if err != nil {
		return nil, err
	}
	orig, err := get(c.Q, origID)
	if err != nil {
		return nil, err
	}
	if dup.SuspectOfID == nil || *dup.SuspectOfID != orig.ID {
		return nil, errs.Conflict("记录状态已变更，请刷新后重试")
	}
	if message := selectionConflict("待合并交易", req.BaseUpdatedAt, dup.UpdatedAt); message != "" {
		return nil, errs.Conflict(message)
	}
	if message := selectionConflict("原交易", req.OriginalUpdatedAt, orig.UpdatedAt); message != "" {
		return nil, errs.Conflict(message)
	}
	mergedRemark := mergeRemarks(orig.Remark, dup.Remark)
	mergedSource := orig.ExternalSource
	mergedExt := orig.ExternalRef
	if mergedSource == "" && dup.ExternalSource != "" {
		mergedSource = dup.ExternalSource
	}
	if mergedExt == "" && dup.ExternalRef != "" {
		mergedExt = dup.ExternalRef
	}
	mergedTags := append([]string{}, orig.Tags...)
	for _, tag := range dup.Tags {
		if !slices.Contains(mergedTags, tag) {
			mergedTags = append(mergedTags, tag)
		}
	}
	if err = eraseWithHistory(c, []Transaction{dup}, "merge"); err != nil {
		return nil, err
	}
	merged := orig.Input
	merged.Remark, merged.Tags = mergedRemark, mergedTags
	merged.ExternalSource, merged.ExternalRef = mergedSource, mergedExt
	updated, err := persist(c, orig.ID, merged, orig.SuspectOfID, orig.UpdatedAt)
	if err == nil {
		err = redirectMergedOrders(c.Q, dup, updated)
	}
	return gin.H{"ok": true, "transaction": updated}, err
}

type DuplicateIgnoreRule struct {
	ID          int64  `json:"id"`
	Type        string `json:"type"`
	AccountID   int64  `json:"account_id"`
	AccountName string `json:"account_name"`
	AmountCents int64  `json:"amount_cents"`
	Remark      string `json:"remark"`
	CreatedAt   string `json:"created_at"`
}

const ruleSelect = `select r.id,r.type,r.account_id,coalesce(a.name,'') as account_name,r.amount_cents,r.remark,r.created_at
 from duplicate_ignore_rules r left join accounts a on a.id=r.account_id`

func listDuplicateRules(c *httpx.C) (any, error) {
	return httpx.Items(db.Select[DuplicateIgnoreRule](c.Q, ruleSelect+" order by r.id desc"))
}

func ignoreRuleKey(accountID int64, remark string) (int64, string) {
	norm := strings.ToLower(strings.TrimSpace(remark))
	if norm != "" {
		return 0, norm
	}
	return accountID, ""
}

func findMatchingRule(q db.Query, tx Transaction) (DuplicateIgnoreRule, bool, error) {
	account, remark := ignoreRuleKey(tx.AccountID, tx.Remark)
	rows, err := db.Select[DuplicateIgnoreRule](q, ruleSelect+" where r.type=? and r.account_id=? and r.amount_cents=? and r.remark=?", tx.Type, account, tx.AmountCents, remark)
	if err != nil || len(rows) == 0 {
		return DuplicateIgnoreRule{}, false, err
	}
	return rows[0], true, nil
}

func isDuplicateIgnored(q db.Query, b Input) (bool, error) {
	account, remark := ignoreRuleKey(b.AccountID, b.Remark)
	var ignored bool
	err := q.QueryRow("select exists(select 1 from duplicate_ignore_rules where type=? and account_id=? and amount_cents=? and remark=?)", b.Type, account, b.AmountCents, remark).Scan(&ignored)
	return ignored, err
}

func ignoreDuplicate(c *httpx.C, preview Transaction) (any, error) {
	// Lock candidates in ID order before comparing Unicode remarks in Go.
	stmt := "select id,account_id,remark,updated_at,suspect_of_id from transactions where suspect_of_id is not null and type=? and amount_cents=? order by id"
	if db.IsPostgres(c.Q) {
		stmt += " for update"
	}
	candidates, err := db.Select[Transaction](c.Q, stmt, preview.Type, preview.AmountCents)
	if err != nil {
		return nil, err
	}
	index := slices.IndexFunc(candidates, func(v Transaction) bool { return v.ID == preview.ID })
	if index < 0 || *candidates[index].SuspectOfID != *preview.SuspectOfID {
		latest, gerr := get(c.Q, preview.ID)
		if gerr == nil && latest.SuspectOfID == nil {
			if rule, found, rerr := findMatchingRule(c.Q, latest); rerr != nil {
				return nil, rerr
			} else if found {
				return gin.H{"ok": true, "transaction": latest, "rule": rule}, nil
			}
		}
		return nil, errs.Conflict("记录状态已变更，请刷新后重试")
	}
	dup := candidates[index]
	account, remark := ignoreRuleKey(dup.AccountID, dup.Remark)
	stamp := c.Stamp()
	_, err = c.Q.Exec(`insert into duplicate_ignore_rules(type,account_id,amount_cents,remark,created_at) values(?,?,?,?,?)
 on conflict(type,account_id,amount_cents,remark) do nothing`, preview.Type, account, preview.AmountCents, remark, stamp)
	if err != nil {
		return nil, err
	}
	rule, err := db.One[DuplicateIgnoreRule](c.Q, ruleSelect+" where r.type=? and r.account_id=? and r.amount_cents=? and r.remark=?", preview.Type, account, preview.AmountCents, remark)
	if err != nil {
		return nil, err
	}
	for _, v := range candidates {
		if a, r := ignoreRuleKey(v.AccountID, v.Remark); a != account || r != remark {
			continue
		}
		old, err := get(c.Q, v.ID)
		if err != nil {
			return nil, err
		}
		if _, err = persist(c, v.ID, old.Input, nil, v.UpdatedAt); err != nil {
			return nil, err
		}
	}
	tx, err := get(c.Q, dup.ID)
	return gin.H{"ok": true, "transaction": tx, "rule": rule}, err
}
