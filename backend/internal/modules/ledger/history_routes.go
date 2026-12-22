package ledger

import (
	"reflect"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

func init() {
	addFeatureRoutes(func(a httpx.API) {
		a.Route("GET", "/transactions/:id/history", listHistory)
		a.Route("GET", "/transactions/trash", listHistory)
		for _, action := range []string{"rollback", "restore", "purge"} {
			a.Route("POST", "/transactions/:id/"+action, func(c *httpx.C) (any, error) { return applyHistory(c, action) })
		}
	})
}

type historyEvent struct {
	ID            int64        `json:"id"`
	TransactionID int64        `json:"transaction_id"`
	Action        string       `json:"action"`
	RecordedAt    string       `json:"recorded_at"`
	ExpiresAt     string       `json:"expires_at"`
	Before        *Transaction `json:"before"`
	After         *Transaction `json:"after"`
	Changes       []string     `json:"changes"`
	PreviewToken  string       `json:"preview_token"`
	CanRollback   bool         `json:"can_rollback"`
	CanRestore    bool         `json:"can_restore"`
}

type historyList struct {
	httpx.Page
	Current *Transaction   `json:"current"`
	Items   []historyEvent `json:"items"`
}

func historyDiff(a, b *Transaction) []string {
	fields := []string{}
	for _, key := range []string{"type", "amount_cents", "account_id", "to_account_id", "category_id", "tags", "occurred_on", "remark", "external_source", "external_ref", "exclude_from_stats", "refund_of_id", "suspect_of_id"} {
		if a == nil || b == nil || !reflect.DeepEqual(historyField(a, key), historyField(b, key)) {
			fields = append(fields, key)
		}
	}
	return fields
}

func historyField(t *Transaction, key string) any {
	switch key {
	case "type":
		return t.Type
	case "amount_cents":
		return t.AmountCents
	case "account_id":
		return t.AccountID
	case "to_account_id":
		return t.ToAccountID
	case "category_id":
		return t.CategoryID
	case "tags":
		return t.Tags
	case "occurred_on":
		return t.OccurredOn
	case "remark":
		return t.Remark
	case "external_source":
		return t.ExternalSource
	case "external_ref":
		return t.ExternalRef
	case "exclude_from_stats":
		return t.ExcludeFromStats
	case "refund_of_id":
		return t.RefundOfID
	default:
		return t.SuspectOfID
	}
}

func (r historyRow) event(book string, current *Transaction) (historyEvent, error) {
	before, after, err := r.snapshots()
	if err != nil {
		return historyEvent{}, err
	}
	event := historyEvent{
		ID: r.ID, TransactionID: r.TransactionID, Action: r.Action, RecordedAt: r.RecordedAt, ExpiresAt: r.ExpiresAt,
		Before: before, After: after, Changes: historyDiff(before, after),
		PreviewToken: digest([]any{book, r, current}),
		CanRestore:   current == nil && r.Action == "delete",
	}
	if current != nil && before != nil && current.CreatedAt == before.CreatedAt && current.ClientKey == before.ClientKey {
		event.CanRollback = digest(current.Input) != digest(before.Input)
	}
	return event, nil
}

func listHistory(c *httpx.C) (any, error) {
	c.Header("Cache-Control", "private, no-store")
	p, err := c.Page(20)
	if err != nil || p.Size > 100 {
		return nil, errs.Invalid()
	}
	result := historyList{Page: p, Items: []historyEvent{}}
	query, arg := latestDeleted+" and h.expires_at>?", any(c.Stamp())
	if c.ID > 0 {
		tx, e := get(c.Q, c.ID)
		if e != nil {
			return nil, e
		}
		result.Current = &tx
		query, arg = " from transaction_history h where h.transaction_id=?", c.ID
	}
	if err = c.Q.QueryRow("select count(*)"+query, arg).Scan(&result.Total); err != nil {
		return nil, err
	}
	rows, err := db.Select[historyRow](c.Q, "select h.*"+query+" order by h.id desc limit ? offset ?", arg, p.Size, p.Offset())
	if err != nil {
		return nil, err
	}
	for _, r := range rows {
		event, e := r.event(c.BookID, result.Current)
		if e != nil {
			return nil, e
		}
		result.Items = append(result.Items, event)
	}
	return result, nil
}
