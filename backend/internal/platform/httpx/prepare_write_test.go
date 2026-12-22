package httpx

import (
	"net/http/httptest"
	"strings"
	"testing"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"

	"github.com/gin-gonic/gin"
)

func TestPrepareWriteRechecksAndCommits(t *testing.T) {
	d, err := db.Open(t.TempDir() + "/prepare.sqlite")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = d.Close() })
	r := gin.New()
	var checks, writes, callbacks int
	api := API{RouterGroup: r.Group("/api"), DB: d, Scope: func(c *C) error {
		c.BeforeRun = func(c *C, body []byte) error {
			checks++
			if string(body) != "{}" {
				t.Errorf("preflight/recheck lost original body: %q", body)
			}
			if c.Q != d.RO && c.Query("case") == "revoked" {
				return errs.Forbidden("revoked")
			}
			return nil
		}
		return nil
	}}
	api.PrepareWrite("/run", func(c *C, write Write) (any, error) {
		if c.Q != d.RO {
			t.Fatal("preflight took a writer")
		}
		if c.Query("case") == "replay" {
			return OK()
		}
		return write(func(c *C) (any, error) {
			writes++
			if _, ok := c.Q.(*db.Tx); !ok {
				t.Fatal("write did not receive a transaction")
			}
			if _, err := c.Q.Exec("insert into requests(key,response) values('prepare','{}')"); err != nil {
				return nil, err
			}
			c.OnCommit(func() {
				callbacks++
				var n int
				if err := d.RO.QueryRow("select count(*) from requests where key='prepare'").Scan(&n); err != nil || n != 1 {
					t.Errorf("callback ran without a visible commit: n=%d err=%v", n, err)
				}
			})
			if c.Query("case") == "rollback" {
				return nil, errs.Conflict("abort")
			}
			return OK()
		})
	})
	for _, tc := range []struct {
		name                            string
		code, checks, writes, callbacks int
	}{
		{"replay", 200, 1, 0, 0},
		{"revoked", 403, 2, 0, 0},
		{"rollback", 409, 2, 1, 0},
		{"commit", 200, 2, 1, 1},
	} {
		checks, writes, callbacks = 0, 0, 0
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest("POST", "/api/run?case="+tc.name, strings.NewReader("{}")))
		if w.Code != tc.code || checks != tc.checks || writes != tc.writes || callbacks != tc.callbacks {
			t.Errorf("%s: status=%d checks=%d writes=%d callbacks=%d", tc.name, w.Code, checks, writes, callbacks)
		}
	}
}
