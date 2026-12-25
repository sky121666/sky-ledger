package ledger

import (
	"encoding/json"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

// Registered in init only. Hooks share the caller's transaction and savepoint.
// Create hooks may suggest a category, never rewrite restored/edited records.
var (
	ledgerCreateHooks  []func(*httpx.C, *Input) error
	ledgerChangeGuards []func(*httpx.C, Transaction, *Input) error
	ledgerWriteHooks   []func(*httpx.C, *Transaction, Transaction) error
)

func addLedgerCreateHook(fn func(*httpx.C, *Input) error) {
	ledgerCreateHooks = append(ledgerCreateHooks, fn)
}

func addLedgerChangeGuard(fn func(*httpx.C, Transaction, *Input) error) {
	ledgerChangeGuards = append(ledgerChangeGuards, fn)
}

func addLedgerWriteHook(fn func(*httpx.C, *Transaction, Transaction) error) {
	ledgerWriteHooks = append(ledgerWriteHooks, fn)
}

func guardLedgerChange(c *httpx.C, old Transaction, next *Input) error {
	for _, check := range ledgerChangeGuards {
		if e := check(c, old, next); e != nil {
			return e
		}
	}
	return nil
}

func syncActorDeviceID(c *httpx.C) string {
	if c.Context == nil {
		return ""
	}
	return c.GetString("sync.actor_device_id")
}

func appendTxSync(c *httpx.C, op string, tx Transaction) error {
	payload := "{}"
	updatedAt := c.Stamp()
	if op == "upsert" {
		raw, err := json.Marshal(tx)
		if err != nil {
			return err
		}
		payload = string(raw)
		if tx.UpdatedAt != "" {
			updatedAt = tx.UpdatedAt
		}
	}
	_, err := db.AppendSyncChange(c.Q, db.SyncChange{
		EntityType:    "transactions",
		EntityID:      tx.ID,
		ClientKey:     tx.ClientKey,
		Op:            op,
		PayloadJSON:   payload,
		UpdatedAt:     updatedAt,
		ActorDeviceID: syncActorDeviceID(c),
	})
	return err
}

func ledgerWritten(c *httpx.C, old *Transaction, next Transaction, action string) error {
	if e := appendHistory(c, action, old, &next); e != nil {
		return e
	}
	if e := appendTxSync(c, "upsert", next); e != nil {
		return e
	}
	for _, hook := range ledgerWriteHooks {
		if e := hook(c, old, next); e != nil {
			return e
		}
	}
	return nil
}

// Version extension-only edits without re-posting money or re-entering hooks.
func touchLedgerTransaction(c *httpx.C, old Transaction) (Transaction, error) {
	stamp := nextUpdatedAt(old.UpdatedAt, c.Stamp())
	result, err := c.Q.Exec("update transactions set updated_at=? where id=? and updated_at=?", stamp, old.ID, old.UpdatedAt)
	if err != nil {
		return Transaction{}, err
	}
	if n, e := result.RowsAffected(); e != nil || n != 1 {
		return Transaction{}, errs.Conflict("交易已变化，请刷新后再试")
	}
	next, err := get(c.Q, old.ID)
	if err != nil {
		return Transaction{}, err
	}
	if err := appendHistory(c, "update", &old, &next); err != nil {
		return Transaction{}, err
	}
	return next, appendTxSync(c, "upsert", next)
}

// Capture ON DELETE SET NULL changes as ordinary, versioned updates. Within
// one batch we already have both original snapshots and delete both records.
func prepareLedgerDeletion(c *httpx.C, txs []Transaction) error {
	selected := make(map[int64]bool, len(txs))
	for _, tx := range txs {
		if err := guardLedgerChange(c, tx, nil); err != nil {
			return err
		}
		selected[tx.ID] = true
	}
	for _, tx := range txs {
		children, err := db.Select[Transaction](c.Q, "select id from transactions where suspect_of_id=? order by id", tx.ID)
		if err != nil {
			return err
		}
		for _, child := range children {
			if selected[child.ID] {
				continue
			}
			locked, err := getForUpdate(c.Q, child.ID)
			if missingTransaction(err) {
				continue
			}
			if err != nil {
				return err
			}
			if locked.SuspectOfID != nil && *locked.SuspectOfID == tx.ID {
				if _, err = persistVersion(c, &locked, locked.Input, nil, nil); err != nil {
					return err
				}
			}
		}
	}
	return nil
}
