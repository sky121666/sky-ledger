package ledger

import (
	"encoding/json"
	"time"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/httpx"
)

const historyRetention = 30 * 24 * time.Hour

type historyRow struct {
	ID            int64  `json:"id"`
	TransactionID int64  `json:"transaction_id"`
	Action        string `json:"action"`
	BeforeJSON    string `json:"before_json"`
	AfterJSON     string `json:"after_json"`
	RecordedAt    string `json:"recorded_at"`
	ExpiresAt     string `json:"expires_at"`
	ClaimsDigest  string `json:"claims_digest"`
}

func appendHistory(c *httpx.C, action string, before, after *Transaction) error {
	prev, err := json.Marshal(before)
	if err != nil {
		return err
	}
	next, err := json.Marshal(after)
	if err != nil {
		return err
	}
	var id int64
	var expires, claims string
	if after != nil {
		id = after.ID
	} else {
		id = before.ID
		expires = c.Now.UTC().Add(historyRetention).Format(time.RFC3339)
		if action == "delete" {
			keys, e := historyClaims(c.Q, id)
			if e != nil {
				return e
			}
			claims = digest(keys)
		}
	}
	_, err = c.Q.Exec(`insert into transaction_history(transaction_id,action,before_json,after_json,recorded_at,expires_at,claims_digest)
 values(?,?,?,?,?,?,?)`, id, action, string(prev), string(next), c.Stamp(), expires, claims)
	return err
}

const latestDeleted = ` from transaction_history h where h.expires_at<>''
 and not exists(select 1 from transactions t where t.id=h.transaction_id)
 and not exists(select 1 from transaction_history newer where newer.transaction_id=h.transaction_id and newer.id>h.id)`

// Reads and restore always enforce the deadline. Remove expired chains lazily on
// writes, never removing old tombstones from a subsequently restored chain.
func sweepHistory(c *httpx.C) error {
	query := "select h.transaction_id" + latestDeleted + " and h.expires_at<=? order by h.expires_at limit 50"
	if db.IsPostgres(c.Q) {
		query += " for update of h skip locked"
	}
	_, err := c.Q.Exec("delete from transaction_history where transaction_id in ("+query+")", c.Stamp())
	return err
}
