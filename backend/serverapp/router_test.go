package serverapp

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
	"sky-ledger/internal/platform/config"
	"sky-ledger/internal/platform/db"
)

func TestSetupRouterPanicRecovery(t *testing.T) {
	d, err := db.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer d.Close()
	cfg := config.Load()
	cfg.Mode = "test"
	r, stop := SetupRouter(d, cfg)
	defer stop()
	r.GET("/api/v1/_test_panic", func(*gin.Context) {
		panic("synthetic router panic")
	})

	for _, gzip := range []bool{false, true} {
		req := httptest.NewRequest(http.MethodGet, "/api/v1/_test_panic", nil)
		if gzip {
			req.Header.Set("Accept-Encoding", "gzip")
		}
		w := httptest.NewRecorder()
		r.ServeHTTP(w, req)
		if w.Code != http.StatusInternalServerError {
			t.Fatalf("gzip=%v status=%d body=%s", gzip, w.Code, w.Body.String())
		}
		var out struct {
			Error struct {
				Code    string `json:"code"`
				Message string `json:"message"`
			} `json:"error"`
		}
		if err := json.Unmarshal(w.Body.Bytes(), &out); err != nil {
			t.Fatalf("gzip=%v invalid json %q: %v", gzip, w.Body.String(), err)
		}
		if out.Error.Code != "500" || out.Error.Message == "" {
			t.Fatalf("unexpected envelope: %+v", out)
		}
	}
}
