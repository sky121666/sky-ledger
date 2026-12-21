package ledger

import (
	"strings"

	"sky-ledger/internal/platform/httpx"
)

func eraseWithBase(c *httpx.C, id int64, baseUpdatedAt string) error {
	if strings.TrimSpace(baseUpdatedAt) != "" {
		t, err := getForUpdate(c.Q, id)
		if err != nil {
			return err
		}
		if err = checkBaseVersion(baseUpdatedAt, t.UpdatedAt); err != nil {
			return err
		}
	}
	return erase(c, []int64{id})
}
