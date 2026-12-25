package splits

import (
	"sky-ledger/internal/modules/ledger/model"
	"sky-ledger/internal/modules/notifications"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/httpx"
)

func WriteHook(c *httpx.C, old *model.Transaction, next model.Transaction) error {
	if old == nil || next.Type != "expense" || next.ExcludeFromStats ||
		(!old.ExcludeFromStats && old.OccurredOn == next.OccurredOn) {
		return nil
	}
	items, err := db.Select[SplitItem](c.Q, "select category_id from transaction_splits where transaction_id=?", next.ID)
	if err == nil && len(items) > 0 {
		return splitAlerts(c, next, items)
	}
	return err
}

func splitAlerts(c *httpx.C, t model.Transaction, items []SplitItem) error {
	if t.Type != "expense" || t.ExcludeFromStats || c.DB == nil {
		return nil
	}
	ids := make([]int64, 0, len(items))
	for _, i := range items {
		ids = append(ids, i.CategoryID)
	}
	if len(items) == 0 && t.CategoryID != nil {
		ids = append(ids, *t.CategoryID)
	}
	return notifications.QueueBudgetCheck(c, t.OccurredOn, false, ids)
}
