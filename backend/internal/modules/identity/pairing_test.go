package identity

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"

	"sky-ledger/internal/platform/auth"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/httpx"

	"github.com/gin-gonic/gin"
)

func openIdentityWithLimiter(t *testing.T, key auth.Key, lim *auth.Limiter) (*db.DB, http.Handler) {
	t.Helper()
	d, err := db.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { d.Close() })
	gin.SetMode(gin.TestMode)
	r := gin.New()
	Register(httpx.API{RouterGroup: r.Group("/api/v1"), DB: d}, key, lim)
	return d, r
}

func issuePairingCode(t *testing.T, h http.Handler, token string) (string, time.Time) {
	t.Helper()
	w := deviceRequest(h, "POST", "pairing-codes", "", token, nil)
	if w.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("expected Cache-Control: no-store, got %q", w.Header().Get("Cache-Control"))
	}
	var out struct {
		Code      string `json:"code"`
		ExpiresAt string `json:"expires_at"`
	}
	if err := json.Unmarshal([]byte(deviceResponse(t, w, 200)), &out); err != nil {
		t.Fatal(err)
	}
	if len(out.Code) != 32 {
		t.Fatalf("unexpected pairing code length: %d", len(out.Code))
	}
	exp, err := time.Parse(time.RFC3339, out.ExpiresAt)
	if err != nil {
		t.Fatalf("invalid expires_at %q: %v", out.ExpiresAt, err)
	}
	return out.Code, exp
}

func TestPairingCreateConsumeReplayAndDeviceListing(t *testing.T) {
	_, h := openIdentityWithLimiter(t, testDeviceKey, auth.NewLimiter(5, 5*time.Minute))
	deviceResponse(t, deviceRequest(h, "POST", "pairing-codes", "", "", nil), 401)

	owner := deviceToken(t, deviceRequest(h, "POST", "init", deviceLogin, "", nil), 201)
	before := time.Now().UTC()
	code, exp := issuePairingCode(t, h, owner)
	if exp.Before(before.Add(pairingTTL-5*time.Second)) || exp.After(before.Add(pairingTTL+5*time.Second)) {
		t.Fatalf("unexpected expiry %s relative to %s", exp, before)
	}

	// Reject malformed/empty/unknown codes.
	for _, body := range []string{`{}`, `{"code":""}`, `{"code":"   "}`, `{"code":"deadbeef"}`} {
		deviceResponse(t, deviceRequest(h, "POST", "pair", body, "", nil), 401)
	}

	// Valid consumption creates a new session and sets HttpOnly cookie (also resets limiter).
	body := fmt.Sprintf(`{"code":%q,"device_name":"随身手机","platform":"Android"}`, code)
	resp := deviceRequest(h, "POST", "pair", body, "", nil)
	pairedToken := deviceToken(t, resp, 200)
	if pairedToken == owner {
		t.Fatal("pairing must create an independent session token")
	}

	// Invalid device metadata should fail 400 without consuming a valid code.
	code2, _ := issuePairingCode(t, h, owner)
	badDevice := fmt.Sprintf(`{"code":%q,"device_name":"bad\nname"}`, code2)
	deviceResponse(t, deviceRequest(h, "POST", "pair", badDevice, "", nil), 400)
	deviceToken(t, deviceRequest(h, "POST", "pair", fmt.Sprintf(`{"code":%q}`, code2), "", nil), 200)

	// Replaying the consumed code must fail with 401.
	deviceResponse(t, deviceRequest(h, "POST", "pair", fmt.Sprintf(`{"code":%q}`, code), "", nil), 401)

	// Paired device must appear in GET /auth/devices.
	rows := deviceList(t, h, owner)
	if len(rows) != 3 {
		t.Fatalf("expected 3 devices after pairing, got %d", len(rows))
	}
	found := false
	for _, row := range rows {
		if row.DeviceName == "随身手机" && row.Platform == "Android" && !row.IsCurrent {
			found = true
		}
	}
	if !found {
		t.Fatalf("paired device missing from list: %+v", rows)
	}

	// Paired session can itself access protected endpoints.
	deviceResponse(t, deviceRequest(h, "GET", "profile", "", pairedToken, nil), 200)
}

func TestPairingStoreHashOnlyExpiryCapAndConcurrency(t *testing.T) {
	store := newPairingStore()
	base := time.Date(2026, 12, 25, 12, 0, 0, 0, time.UTC)

	code, exp, err := store.create(base)
	if err != nil {
		t.Fatal(err)
	}
	if !exp.Equal(base.Add(pairingTTL)) {
		t.Fatalf("got expiry %s, want %s", exp, base.Add(pairingTTL))
	}
	wantHash := sha256.Sum256([]byte(code))
	if len(store.entries) != 1 || store.entries[0].hash != wantHash {
		t.Fatal("store must keep only the SHA-256 hash of the pairing code")
	}

	// Expired code is rejected and pruned.
	if store.consume(code, base.Add(pairingTTL)) {
		t.Fatal("expired pairing code must be rejected")
	}
	if len(store.entries) != 0 {
		t.Fatalf("expected expired entry to be pruned, got %d", len(store.entries))
	}

	// Cap at 16 active codes; adding the 17th evicts the oldest.
	codes := make([]string, 0, maxPairingCodes+1)
	for i := range maxPairingCodes + 1 {
		c, _, createErr := store.create(base.Add(time.Duration(i) * time.Second))
		if createErr != nil {
			t.Fatal(createErr)
		}
		codes = append(codes, c)
	}
	if len(store.entries) != maxPairingCodes {
		t.Fatalf("expected %d entries, got %d", maxPairingCodes, len(store.entries))
	}
	if store.consume(codes[0], base.Add(time.Minute)) {
		t.Fatal("oldest code should have been evicted when cap was exceeded")
	}

	// Concurrent consumption of the same valid code: exactly one winner.
	target := codes[len(codes)-1]
	const workers = 12
	results := make(chan bool, workers)
	var wg sync.WaitGroup
	for range workers {
		wg.Go(func() { results <- store.consume(target, base.Add(time.Minute)) })
	}
	wg.Wait()
	close(results)
	wins := 0
	for ok := range results {
		if ok {
			wins++
		}
	}
	if wins != 1 {
		t.Fatalf("expected exactly 1 concurrent winner, got %d", wins)
	}
}

func TestPairingRateLimitAndReset(t *testing.T) {
	lim := auth.NewLimiter(5, 5*time.Minute)
	_, h := openIdentityWithLimiter(t, testDeviceKey, lim)
	owner := deviceToken(t, deviceRequest(h, "POST", "init", deviceLogin, "", nil), 201)
	code, _ := issuePairingCode(t, h, owner)

	// 4 failures still leave room for a valid pairing attempt that resets the counter.
	for range 4 {
		deviceResponse(t, deviceRequest(h, "POST", "pair", `{"code":"invalid-code"}`, "", nil), 401)
	}
	deviceResponse(t, deviceRequest(h, "POST", "pair", fmt.Sprintf(`{"code":%q}`, code), "", nil), 200)

	// Counter was reset, so 5 new failures are allowed before the 6th is rate-limited.
	for range 5 {
		deviceResponse(t, deviceRequest(h, "POST", "pair", `{"code":"invalid-code"}`, "", nil), 401)
	}
	blocked := deviceRequest(h, "POST", "pair", `{"code":"invalid-code"}`, "", nil)
	deviceResponse(t, blocked, 429)
	if retry := strings.TrimSpace(blocked.Header().Get("Retry-After")); retry == "" {
		t.Fatal("expected Retry-After header on 429 response")
	}
}
