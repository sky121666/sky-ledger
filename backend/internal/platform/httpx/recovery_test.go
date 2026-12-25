package httpx

import (
	"bytes"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestRecoveryReturnsJSON500AndRedactsSecrets(t *testing.T) {
	gin.SetMode(gin.TestMode)
	var logs bytes.Buffer
	oldOut := log.Writer()
	log.SetOutput(&logs)
	defer log.SetOutput(oldOut)

	r := gin.New()
	r.Use(Recovery(), Compress())
	r.GET("/api/v1/boom", func(c *gin.Context) {
		panic("boom Bearer top-secret-jwt sk-live-12345678")
	})
	r.GET("/api/v1/err", func(c *gin.Context) {
		WriteError(c, errors.New("db fail password=my-pass-999 sky_wh_abcdef"))
	})

	for _, acceptGzip := range []bool{false, true} {
		req := httptest.NewRequest(http.MethodGet, "/api/v1/boom", nil)
		if acceptGzip {
			req.Header.Set("Accept-Encoding", "gzip")
		}
		w := httptest.NewRecorder()
		r.ServeHTTP(w, req)
		if w.Code != http.StatusInternalServerError {
			t.Fatalf("gzip=%v status=%d body=%s", acceptGzip, w.Code, w.Body.String())
		}
		var body struct {
			Error struct {
				Code    string `json:"code"`
				Message string `json:"message"`
			} `json:"error"`
		}
		if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil {
			t.Fatalf("gzip=%v invalid JSON body=%q: %v", acceptGzip, w.Body.String(), err)
		}
		if body.Error.Code != "500" || body.Error.Message == "" {
			t.Fatalf("unexpected error payload: %+v", body)
		}
	}

	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/v1/err", nil))
	if w.Code != http.StatusInternalServerError {
		t.Fatalf("status=%d body=%s", w.Code, w.Body.String())
	}

	logged := logs.String()
	for _, secret := range []string{"top-secret-jwt", "sk-live-12345678", "my-pass-999", "sky_wh_abcdef"} {
		if strings.Contains(logged, secret) {
			t.Fatalf("log leaked secret %q: %s", secret, logged)
		}
	}
	if !strings.Contains(logged, "http panic error GET /api/v1/boom") || !strings.Contains(logged, "http internal error GET /api/v1/err") {
		t.Fatalf("missing structured error logs: %s", logged)
	}
}
