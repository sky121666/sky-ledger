package identity

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"sky-ledger/internal/platform/auth"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/httpx"

	"github.com/gin-gonic/gin"
	"github.com/golang-jwt/jwt/v5"
)

const testDeviceKey auth.Key = "test-only-device-key"
const deviceLogin = `{"username":"fixture","password":"random-fixture"}`

func openIdentity(t *testing.T, path string, key auth.Key) (*db.DB, http.Handler) {
	t.Helper()
	d, err := db.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { d.Close() })
	gin.SetMode(gin.TestMode)
	r := gin.New()
	Register(httpx.API{RouterGroup: r.Group("/api/v1"), DB: d}, key, nil)
	return d, r
}

func deviceRequest(h http.Handler, method, path, body, token string, cookie *http.Cookie) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, "/api/v1/auth/"+path, strings.NewReader(body))
	if token != "" {
		r.Header.Set("Authorization", "Bearer "+token)
	}
	if cookie != nil {
		r.AddCookie(cookie)
	}
	r.Header.Set("User-Agent", "Mozilla/5.0 (iPhone) Safari/605.1.15 private-detail")
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return w
}

func deviceResponse(t *testing.T, w *httptest.ResponseRecorder, want int) string {
	t.Helper()
	if w.Code != want {
		t.Fatalf("HTTP %d, want %d", w.Code, want)
	}
	return w.Body.String()
}

func deviceToken(t *testing.T, w *httptest.ResponseRecorder, want int) string {
	t.Helper()
	var response struct {
		Token string `json:"token"`
	}
	if json.Unmarshal([]byte(deviceResponse(t, w, want)), &response) != nil || response.Token == "" {
		t.Fatal("missing token")
	}
	cookies := w.Result().Cookies()
	if len(cookies) != 1 || !cookies[0].HttpOnly || cookies[0].Value != response.Token {
		t.Fatal("cookie and token must identify the same session")
	}
	return response.Token
}

func deviceList(t *testing.T, h http.Handler, token string) []device {
	t.Helper()
	w := deviceRequest(h, "GET", "devices", "", token, nil)
	body := deviceResponse(t, w, 200)
	for _, v := range []string{"private-detail", token, "token_hash", "key_tag"} {
		if strings.Contains(body, v) {
			t.Fatal("device response exposed private fields")
		}
	}
	var out struct {
		Items []device `json:"items"`
	}
	if json.Unmarshal([]byte(body), &out) != nil || len(out.Items) == 0 || !out.Items[0].IsCurrent {
		t.Fatal("expected current device first")
	}
	for _, v := range out.Items[1:] {
		if v.IsCurrent {
			t.Fatal("multiple current devices")
		}
	}
	return out.Items
}

func TestDevicesPersistAcrossRestartAndRejectUnregisteredTokens(t *testing.T) {
	path := t.TempDir() + "/identity.db"
	d, h := openIdentity(t, path, testDeviceKey)
	var count int
	if err := d.RO.QueryRow("select count(*) from auth_sessions").Scan(&count); err != nil || count != 0 || slices.Contains(db.BusinessTablesV8(), "auth_sessions") {
		t.Fatalf("empty private table: %d %v", count, err)
	}
	resp := deviceRequest(h, "POST", "init", deviceLogin, "", nil)
	token := deviceToken(t, resp, 201)
	cookie := resp.Result().Cookies()[0]
	var hash string
	if err := d.RO.QueryRow("select token_hash from auth_sessions").Scan(&hash); err != nil || len(hash) != 64 || strings.Contains(hash, token) {
		t.Fatal("expected a token fingerprint")
	}
	if err := d.Close(); err != nil {
		t.Fatal(err)
	}
	d, h = openIdentity(t, path, testDeviceKey)
	deviceResponse(t, deviceRequest(h, "GET", "profile", "", "", cookie), 200)
	rows := deviceList(t, h, token)
	if len(rows) != 1 || rows[0].Platform != "iOS" || rows[0].DeviceName != "Safari" || rows[0].LastSyncAt != nil {
		t.Fatalf("unexpected device rows %+v", rows)
	}
	for _, id := range []string{"", "never-recorded"} {
		unregistered, err := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.RegisteredClaims{
			ID: id, Subject: "0", ExpiresAt: jwt.NewNumericDate(time.Now().Add(time.Hour)),
		}).SignedString([]byte(testDeviceKey))
		if err != nil {
			t.Fatal(err)
		}
		deviceResponse(t, deviceRequest(h, "GET", "profile", "", unregistered, cookie), 401)
	}
	if _, err := d.RW.Exec("update auth_sessions set expires_at='2001-01-01T00:00:00Z'"); err != nil {
		t.Fatal(err)
	}
	deviceResponse(t, deviceRequest(h, "GET", "devices", "", token, nil), 401)
	deviceResponse(t, deviceRequest(h, "GET", "profile", "", "", cookie), 401)
	fresh := deviceToken(t, deviceRequest(h, "POST", "login", deviceLogin, "", nil), 200)
	if list := deviceList(t, h, fresh); len(list) != 1 || list[0].ID == rows[0].ID {
		t.Fatal("expired sessions must not be listed or reused")
	}
	if err := d.Close(); err != nil {
		t.Fatal(err)
	}
	_, h = openIdentity(t, path, "rotated-key")
	deviceResponse(t, deviceRequest(h, "GET", "devices", "", fresh, nil), 401)
	rotated := deviceToken(t, deviceRequest(h, "POST", "login", deviceLogin, "", nil), 200)
	if len(deviceList(t, h, rotated)) != 1 {
		t.Fatal("rotated credentials appeared as active")
	}
}

func TestDevicesConcurrentLoginAndRevocation(t *testing.T) {
	_, h := openIdentity(t, ":memory:", testDeviceKey)
	initial := deviceRequest(h, "POST", "init", deviceLogin, "", nil)
	owner := deviceToken(t, initial, 201)
	const n = 4
	var rec [n]*httptest.ResponseRecorder
	var wg sync.WaitGroup
	for i := range rec {
		wg.Go(func() { rec[i] = deviceRequest(h, "POST", "login", deviceLogin, "", nil) })
	}
	wg.Wait()
	seen := map[string]bool{owner: true}
	for _, w := range rec {
		tok := deviceToken(t, w, 200)
		if seen[tok] {
			t.Fatal("parallel logins reused a token")
		}
		seen[tok] = true
	}
	if len(deviceList(t, h, owner)) != n+1 {
		t.Fatal("lost parallel login")
	}
	other := deviceToken(t, rec[0], 200)
	otherCookie := rec[0].Result().Cookies()[0]
	target := fmt.Sprintf("devices/%d", deviceList(t, h, other)[0].ID)
	deviceResponse(t, deviceRequest(h, "DELETE", target, "", other, nil), 400)
	deviceResponse(t, deviceRequest(h, "DELETE", target, "", owner, nil), 200)
	deviceResponse(t, deviceRequest(h, "DELETE", target, "", owner, nil), 404)
	deviceResponse(t, deviceRequest(h, "GET", "profile", "", other, nil), 401)
	deviceResponse(t, deviceRequest(h, "GET", "profile", "", "", otherCookie), 401)
	deviceResponse(t, deviceRequest(h, "GET", "profile", "", other, initial.Result().Cookies()[0]), 401)
	for i := 1; i < n; i++ {
		deviceResponse(t, deviceRequest(h, "GET", "profile", "", "", rec[i].Result().Cookies()[0]), 200)
	}
	resp := deviceRequest(h, "POST", "devices/logout-others", "", "", initial.Result().Cookies()[0])
	if !strings.Contains(deviceResponse(t, resp, 200), `"revoked":3`) {
		t.Fatal("wrong number of revoked sessions")
	}
	for tok := range seen {
		if tok != owner {
			deviceResponse(t, deviceRequest(h, "GET", "devices", "", tok, nil), 401)
		}
	}
	if len(deviceList(t, h, owner)) != 1 {
		t.Fatal("only owner should remain")
	}
	resp = deviceRequest(h, "POST", "logout", "", "", initial.Result().Cookies()[0])
	deviceResponse(t, resp, 200)
	if cookies := resp.Result().Cookies(); len(cookies) != 1 || cookies[0].MaxAge >= 0 {
		t.Fatal("logout must clear cookie")
	}
	deviceResponse(t, deviceRequest(h, "GET", "profile", "", owner, nil), 401)
	deviceResponse(t, deviceRequest(h, "POST", "logout", "", owner, nil), 200)
	deviceResponse(t, deviceRequest(h, "POST", "logout", "", "", nil), 200)
}

func TestDevicesChangePasswordRollbackAndRotation(t *testing.T) {
	d, h := openIdentity(t, ":memory:", testDeviceKey)
	owner := deviceToken(t, deviceRequest(h, "POST", "init", deviceLogin, "", nil), 201)
	body := `{"username":"fixture","password":"random-fixture","device_name":"  书房  ","platform":"Linux"}`
	resp := deviceRequest(h, "POST", "login", body, "", nil)
	other := deviceToken(t, resp, 200)
	for _, bad := range []string{strings.Repeat("测", 65), "含\\n换行", "危险\\u202e"} {
		deviceResponse(t, deviceRequest(h, "POST", "login", strings.Replace(body, "书房", bad, 1), "", nil), 400)
	}
	change := `{"current_password":"random-fixture","new_password":"other-fixture"}`
	if _, err := d.RW.Exec(`create trigger block_device before insert on auth_sessions begin select raise(abort,'fixture'); end`); err != nil {
		t.Fatal(err)
	}
	failed := deviceRequest(h, "POST", "password", change, other, nil)
	if failed.Code < 400 || len(failed.Result().Cookies()) != 0 {
		t.Fatal("failed rotation exposed a cookie")
	}
	if len(deviceList(t, h, owner)) != 2 {
		t.Fatal("failed rotation discarded existing sessions")
	}
	if _, err := d.RW.Exec(`drop trigger block_device`); err != nil {
		t.Fatal(err)
	}
	changed := deviceRequest(h, "POST", "password", change, other, nil)
	token := deviceToken(t, changed, 200)
	remaining := deviceList(t, h, token)
	if len(remaining) != 1 || remaining[0].DeviceName != "书房" || remaining[0].Platform != "Linux" {
		t.Fatal("rotation must preserve device information")
	}
	for _, tok := range []string{owner, other} {
		deviceResponse(t, deviceRequest(h, "GET", "profile", "", tok, nil), 401)
	}
	deviceResponse(t, deviceRequest(h, "GET", "profile", "", "", resp.Result().Cookies()[0]), 401)
	deviceResponse(t, deviceRequest(h, "GET", "profile", "", "", changed.Result().Cookies()[0]), 200)
	deviceResponse(t, deviceRequest(h, "POST", "login", deviceLogin, "", nil), 401)
	deviceResponse(t, deviceRequest(h, "POST", "login", strings.Replace(deviceLogin, "random-fixture", "other-fixture", 1), "", nil), 200)
	deviceResponse(t, deviceRequest(h, "POST", "logout", "", token, nil), 200)
	deviceResponse(t, deviceRequest(h, "GET", "profile", "", "", changed.Result().Cookies()[0]), 401)
}

func TestDevicesRecentReadsAvoidSQLiteWriter(t *testing.T) {
	d, h := openIdentity(t, ":memory:", testDeviceKey)
	owner := deviceToken(t, deviceRequest(h, "POST", "init", deviceLogin, "", nil), 201)
	writer, err := d.RW.BeginTx(t.Context(), nil)
	if err != nil {
		t.Fatal(err)
	}
	defer writer.Rollback()
	before := d.RW.Stats().WaitCount
	done := make(chan *httptest.ResponseRecorder, 1)
	go func() { done <- deviceRequest(h, "GET", "profile", "", owner, nil) }()
	select {
	case w := <-done:
		deviceResponse(t, w, 200)
	case <-time.After(time.Second):
		_ = writer.Rollback()
		<-done
		t.Fatal("recent authenticated GET waited for the SQLite writer")
	}
	if d.RW.Stats().WaitCount != before {
		t.Fatal("recent authenticated GET attempted a write")
	}
	if err := writer.Rollback(); err != nil {
		t.Fatal(err)
	}
	const old = "2001-01-01T00:00:00.000Z"
	if _, err := d.RW.Exec("update auth_sessions set last_active_at=?", old); err != nil {
		t.Fatal(err)
	}
	deviceResponse(t, deviceRequest(h, "GET", "profile", "", owner, nil), 200)
	rows := deviceList(t, h, owner)
	if rows[0].LastActiveAt == old || rows[0].LastSyncAt != nil {
		t.Fatal("stale activity must be refreshed independently of sync")
	}
}
