package ledger

import "sky-ledger/internal/platform/httpx"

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
