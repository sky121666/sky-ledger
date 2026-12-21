package analytics

import (
	"database/sql"
	"testing"
	"time"

	"sky-ledger/internal/platform/db"
)

type counted struct {
	*db.Conn
	calls int
}

func (c *counted) Query(s string, args ...any) (*sql.Rows, error) {
	c.calls++
	return c.Conn.Query(s, args...)
}

func TestTrendQueryCount(t *testing.T) {
	d, e := db.Open(":memory:")
	if e != nil {
		t.Fatal(e)
	}
	defer d.Close()
	for _, n := range []int{7, 31, 12} {
		q := &counted{Conn: d.RO}
		points, e := Trend(q, time.Date(2024, 1, 1, 0, 0, 0, 0, time.UTC), n, n == 12)
		if e != nil || len(points) != n || q.calls != 1 {
			t.Fatalf("points=%d queries=%d err=%v", len(points), q.calls, e)
		}
	}
}
