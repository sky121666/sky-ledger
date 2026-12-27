package accounts

import (
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"

	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"

	"github.com/gin-gonic/gin"
)

func newLiveRateContext(query string) *httpx.C {
	gin.SetMode(gin.TestMode)
	w := httptest.NewRecorder()
	gc, _ := gin.CreateTestContext(w)
	gc.Request = httptest.NewRequest(http.MethodGet, "/api/v1/rates/live"+query, nil)
	return &httpx.C{Context: gc}
}

func TestLiveRatesFetchAndCache(t *testing.T) {
	var hits atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{
			"result": "success",
			"base_code": "CNY",
			"time_last_update_unix": 1766793600,
			"rates": {
				"CNY": 1,
				"USD": 0.13793103448275862,
				"HKD": 1.075268817204301,
				"JPY": 21.05263157894737,
				"EUR": 0.13157894736842105,
				"GBP": 0.10989010989010989
			}
		}`))
	}))
	defer srv.Close()

	t.Setenv("LEDGER_FX_API_URL", srv.URL+"/latest/{base}")

	res1, err := liveRates(newLiveRateContext("?base=CNY"))
	if err != nil {
		t.Fatal(err)
	}
	payload := res1.(liveRatesPayload)
	if payload.BaseCurrency != "CNY" || payload.UpdatedAt == "" {
		t.Fatalf("unexpected payload header: %+v", payload)
	}
	if payload.Rates["USD"] != 725000000 {
		t.Fatalf("USD rate_e8 = %d, want 725000000", payload.Rates["USD"])
	}
	if payload.Rates["JPY"] != 4750000 {
		t.Fatalf("JPY rate_e8 = %d, want 4750000", payload.Rates["JPY"])
	}
	for _, code := range []string{"USD", "HKD", "JPY", "EUR", "GBP"} {
		if payload.Rates[code] <= 0 {
			t.Fatalf("missing rate for %s", code)
		}
	}

	// Second call should hit 6h in-memory cache
	if _, err := liveRates(newLiveRateContext("?base=CNY")); err != nil {
		t.Fatal(err)
	}
	if hits.Load() != 1 {
		t.Fatalf("expected 1 upstream hit due to cache, got %d", hits.Load())
	}
}

func TestLiveRatesOfflineReturns502(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusInternalServerError)
	}))
	defer srv.Close()

	t.Setenv("LEDGER_FX_API_URL", srv.URL+"/fail/{base}")

	_, err := liveRates(newLiveRateContext("?base=CNY"))
	appErr, ok := err.(*errs.AppError)
	if !ok || appErr.Status != 502 {
		t.Fatalf("expected 502 AppError, got %T %v", err, err)
	}
}
