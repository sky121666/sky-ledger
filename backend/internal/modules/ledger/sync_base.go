package ledger

import (
	"database/sql"
	"errors"

	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

func eraseWithBase(c *httpx.C, id int64, baseUpdatedAt string) error {
	t, err := getForUpdate(c.Q, id)
	if err != nil {
		return err
	}
	if err = checkBaseVersion(baseUpdatedAt, t.UpdatedAt); err != nil {
		return err
	}
	return eraseLocked(c, []Transaction{t})
}

// ValidateSyncKey normalizes and validates a client-supplied sync key.
func ValidateSyncKey(raw string) (string, error) {
	return validateSyncKey(raw)
}

// UpdateWithConflictPreservation applies a transaction update. When baseUpdatedAt
// is stale, the existing server version is preserved in transaction_history
// (via persistVersion's update history entry) before applying the new edit.
func UpdateWithConflictPreservation(c *httpx.C, id int64, b Input, baseUpdatedAt string) (Transaction, *Transaction, bool, error) {
	existing, err := getForUpdate(c.Q, id)
	if err != nil {
		return Transaction{}, nil, false, err
	}
	conflictPreserved := false
	if baseUpdatedAt != "" {
		if err := checkBaseVersion(baseUpdatedAt, existing.UpdatedAt); err != nil {
			var appErr *errs.AppError
			if errors.As(err, &appErr) && appErr.Status == 409 {
				conflictPreserved = true
			} else {
				return Transaction{}, nil, false, err
			}
		}
	}
	base := baseUpdatedAt
	if conflictPreserved {
		base = ""
	}
	next, err := writeVersion(c, id, b, base, nil)
	if err != nil {
		return Transaction{}, nil, false, err
	}
	if conflictPreserved {
		prev := existing
		return next, &prev, true, nil
	}
	return next, nil, false, nil
}

// DeleteSync deletes a transaction by ID or client_key, honoring optional baseUpdatedAt.
func DeleteSync(c *httpx.C, id int64, clientKey, baseUpdatedAt string) (bool, int64, string, error) {
	if id == 0 && clientKey != "" {
		err := c.Q.QueryRow("select id from transactions where client_key=?", clientKey).Scan(&id)
		if errors.Is(err, sql.ErrNoRows) {
			return false, 0, clientKey, nil
		}
		if err != nil {
			return false, 0, clientKey, err
		}
	}
	if id <= 0 {
		return false, 0, clientKey, errs.Invalid()
	}
	t, err := getForUpdate(c.Q, id)
	if err != nil {
		var appErr *errs.AppError
		if errors.Is(err, sql.ErrNoRows) || (errors.As(err, &appErr) && appErr.Status == 404) {
			return false, id, clientKey, nil
		}
		return false, id, clientKey, err
	}
	if err = checkBaseVersion(baseUpdatedAt, t.UpdatedAt); err != nil {
		return false, t.ID, t.ClientKey, err
	}
	if err = eraseLocked(c, []Transaction{t}); err != nil {
		return false, t.ID, t.ClientKey, err
	}
	return true, t.ID, t.ClientKey, nil
}
