package auth

import (
	"context"
	"log"
	"net/http"
	"sync"
	"time"

	"sky-ledger/internal/platform/db"

	"github.com/gin-gonic/gin"
)

func activityStamp(t time.Time) string {
	return t.UTC().Format("2006-01-02T15:04:05.000Z")
}

// TrackActivity runs outside the endpoint transaction, including for read-only
// requests and isolated books. Never acquire a second writer inside a handler.
func TrackActivity(d *db.DB) gin.HandlerFunc {
	var updating sync.Map
	return func(c *gin.Context) {
		c.Next()
		s := sessionOf(c)
		if s.id == 0 || c.Writer.Status() < 200 || c.Writer.Status() >= 300 {
			return
		}
		now := time.Now()
		synced := c.Request.Method == http.MethodPost && c.FullPath() == "/api/v1/transactions/sync" && c.GetBool("auth.syncApplied")
		// Avoid taking SQLite's single writer on every GET. Coalesce concurrent
		// activity updates per session, but always persist a committed sync.
		timeout := 2 * time.Second
		if synced {
			timeout = 15 * time.Second
		} else {
			if s.active >= activityStamp(now.Add(-30*time.Second)) {
				return
			}
			if _, busy := updating.LoadOrStore(s.id, struct{}{}); busy {
				return
			}
			defer updating.Delete(s.id)
		}
		stamp := activityStamp(now)
		// Concurrent responses can finish out of order. An update never recreates
		// a revoked session, and an older completion never moves a clock back.
		stmt := `update auth_sessions set last_active_at=case
			when last_active_at<? then ? else last_active_at end`
		args := []any{stamp, stamp}
		if synced {
			stmt += `, last_sync_at=case when last_sync_at is null or last_sync_at<? then ? else last_sync_at end`
			args = append(args, stamp, stamp)
		}
		ctx, cancel := context.WithTimeout(context.WithoutCancel(c.Request.Context()), timeout)
		defer cancel()
		_, err := d.RW.ExecContext(ctx, stmt+" where id=? and token_hash=?", append(args, s.id, s.hash)...)
		if err != nil {
			log.Print("auth: could not record session activity")
		}
	}
}
