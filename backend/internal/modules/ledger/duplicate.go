package ledger

import (
	"encoding/json"
	"slices"

	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"

	"github.com/gin-gonic/gin"
)

func resolveDuplicate(c *httpx.C) (any, error) {
	req, err := httpx.Bind[resolveDupRequest](c)
	if err != nil {
		return nil, err
	}
	if !httpx.In(req.Action, "merge keep") {
		return nil, errs.Invalid()
	}
	preview, err := get(c.Q, c.ID)
	if err != nil {
		return nil, err
	}
	if preview.SuspectOfID == nil || *preview.SuspectOfID == preview.ID {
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
		if _, err = c.Q.Exec("update transactions set suspect_of_id=null,updated_at=? where id=?", nextUpdatedAt(dup.UpdatedAt, c.Stamp()), dup.ID); err != nil {
			return nil, err
		}
		tx, err := get(c.Q, dup.ID)
		return gin.H{"ok": true, "transaction": tx}, err
	}
	origID := *preview.SuspectOfID
	// Lock both rows strictly in ascending ID order to prevent PostgreSQL deadlocks.
	firstID, secondID := origID, c.ID
	if secondID < firstID {
		firstID, secondID = secondID, firstID
	}
	if _, err = getForUpdate(c.Q, firstID); err != nil {
		return nil, err
	}
	if _, err = getForUpdate(c.Q, secondID); err != nil {
		return nil, err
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
	if err = erase(c, []int64{dup.ID}); err != nil {
		return nil, err
	}
	rawTags, err := json.Marshal(mergedTags)
	if err != nil {
		return nil, err
	}
	if _, err = c.Q.Exec("update transactions set remark=?,tags=?,external_source=?,external_ref=?,updated_at=? where id=?", mergedRemark, string(rawTags), mergedSource, mergedExt, nextUpdatedAt(orig.UpdatedAt, c.Stamp()), orig.ID); err != nil {
		return nil, err
	}
	updated, err := get(c.Q, orig.ID)
	return gin.H{"ok": true, "transaction": updated}, err
}
