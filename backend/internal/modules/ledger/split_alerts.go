package ledger

import (
	"sky-ledger/internal/modules/notifications"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/httpx"
)

func init() {
	addLedgerWriteHook(func(c *httpx.C, old *Transaction, next Transaction) error {
		if old == nil || next.Type != "expense" || next.ExcludeFromStats ||
			(!old.ExcludeFromStats && old.OccurredOn == next.OccurredOn) {
			return nil
		}
		items, err := db.Select[SplitItem](c.Q, "select category_id from transaction_splits where transaction_id=?", next.ID)
		if err == nil && len(items) > 0 {
			splitAlerts(c, next, items)
		}
		return err
	})
}

func splitAlerts(c *httpx.C, t Transaction, items []SplitItem) {
	if t.Type != "expense" || t.ExcludeFromStats || c.Context == nil || c.DB == nil {
		return
	}
	ids := make([]int64, 0, len(items))
	for _, i := range items {
		ids = append(ids, i.CategoryID)
	}
	if len(items) == 0 && t.CategoryID != nil {
		ids = append(ids, *t.CategoryID)
	}
	d, now := c.DB, c.Now
	c.OnCommit(func() { notifications.TriggerCategoryAlerts(d, now, t.OccurredOn, ids) })
}
