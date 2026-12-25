package sync

import (
	"encoding/json"
	"strconv"
	"strings"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

func Register(a httpx.API) {
	a.Route("GET", "/sync/status", status)
	a.Route("GET", "/sync/pull", pull)
	a.Route("POST", "/sync/push", push)
}

func status(c *httpx.C) (any, error) {
	epoch, err := db.SyncEpoch(c.Q)
	if err != nil {
		return nil, err
	}
	latestSeq, err := db.LatestSyncSeq(c.Q)
	if err != nil {
		return nil, err
	}
	return StatusResponse{
		BookEpoch:  epoch,
		LatestSeq:  latestSeq,
		ServerTime: c.Stamp(),
	}, nil
}

func pull(c *httpx.C) (any, error) {
	epoch, err := db.SyncEpoch(c.Q)
	if err != nil {
		return nil, err
	}
	if reqEpoch := strings.TrimSpace(c.Query("book_epoch")); reqEpoch != "" && reqEpoch != epoch {
		return nil, resetRequiredErr()
	}
	var sinceSeq int64
	if raw := strings.TrimSpace(c.Query("since_seq")); raw != "" {
		n, err := strconv.ParseInt(raw, 10, 64)
		if err != nil || n < 0 {
			return nil, errs.Invalid()
		}
		sinceSeq = n
	}
	limit := defaultPullLimit
	if raw := strings.TrimSpace(c.Query("limit")); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n <= 0 {
			return nil, errs.Invalid()
		}
		limit = min(n, maxPullLimit)
	}
	rows, err := db.Select[db.SyncChange](
		c.Q,
		`select seq,entity_type,entity_id,client_key,op,payload_json,updated_at,actor_device_id
		 from sync_changes where seq>? order by seq asc limit ?`,
		sinceSeq, limit+1,
	)
	if err != nil {
		return nil, err
	}
	hasMore := false
	if len(rows) > limit {
		hasMore = true
		rows = rows[:limit]
	}
	changes := make([]ChangeItem, 0, len(rows))
	nextSeq := sinceSeq
	for _, r := range rows {
		rawPayload := json.RawMessage(r.PayloadJSON)
		if !json.Valid(rawPayload) {
			rawPayload = json.RawMessage("{}")
		}
		changes = append(changes, ChangeItem{
			Seq:           r.Seq,
			EntityType:    r.EntityType,
			EntityID:      r.EntityID,
			ClientKey:     r.ClientKey,
			Op:            r.Op,
			Payload:       rawPayload,
			UpdatedAt:     r.UpdatedAt,
			ActorDeviceID: r.ActorDeviceID,
		})
		nextSeq = r.Seq
	}
	return PullResponse{
		BookEpoch: epoch,
		Changes:   changes,
		NextSeq:   nextSeq,
		HasMore:   hasMore,
	}, nil
}
