package identity

import (
	"crypto/tls"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"sky-ledger/internal/platform/auth"
	"sky-ledger/internal/platform/buildinfo"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/httpx"

	"github.com/gin-gonic/gin"
)

func TestHealthUsesBuildinfoVersion(t *testing.T) {
	_, h, _ := openIdentityWithOptions(t, Options{JWTSecretPersistent: true})
	req := httptest.NewRequest(http.MethodGet, "/api/v1/health", nil)
	w := httptest.NewRecorder()
	h.ServeHTTP(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("HTTP %d, want 200", w.Code)
	}
	var body map[string]any
	if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if body["version"] != buildinfo.Current().Version {
		t.Fatalf("health version = %v, want %q", body["version"], buildinfo.Current().Version)
	}
	if int(body["schema_version"].(float64)) != db.CurrentSchemaVersion {
		t.Fatalf("health schema_version = %v, want %d", body["schema_version"], db.CurrentSchemaVersion)
	}
}

func TestAuthStatusDiagnosticsVisibilityAndTransport(t *testing.T) {
	auth.SetTrustedProxies([]string{"127.0.0.1/32", "::1/128"})
	_, h, token := openIdentityWithOptions(t, Options{JWTSecretPersistent: true})

	// Unauthenticated: public fields only, no diagnostic fields.
	req := httptest.NewRequest(http.MethodGet, "/api/v1/auth/status", nil)
	w := httptest.NewRecorder()
	h.ServeHTTP(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("HTTP %d, want 200", w.Code)
	}
	var pub map[string]any
	if err := json.Unmarshal(w.Body.Bytes(), &pub); err != nil {
		t.Fatal(err)
	}
	for _, hidden := range []string{"version", "schema_version", "jwt_secret_persistent", "secure_transport"} {
		if _, exists := pub[hidden]; exists {
			t.Fatalf("unauthenticated /auth/status must not expose %q", hidden)
		}
	}

	// Authenticated owner over plain HTTP.
	req = httptest.NewRequest(http.MethodGet, "/api/v1/auth/status", nil)
	req.RemoteAddr = "127.0.0.1:12345"
	req.Header.Set("Authorization", "Bearer "+token)
	w = httptest.NewRecorder()
	h.ServeHTTP(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("HTTP %d, want 200", w.Code)
	}
	var authed map[string]any
	if err := json.Unmarshal(w.Body.Bytes(), &authed); err != nil {
		t.Fatal(err)
	}
	if authed["version"] != buildinfo.Current().Version {
		t.Fatalf("version = %v, want %q", authed["version"], buildinfo.Current().Version)
	}
	if int(authed["schema_version"].(float64)) != db.CurrentSchemaVersion {
		t.Fatalf("schema_version = %v, want %d", authed["schema_version"], db.CurrentSchemaVersion)
	}
	if authed["jwt_secret_persistent"] != true {
		t.Fatalf("jwt_secret_persistent = %v, want true", authed["jwt_secret_persistent"])
	}
	if authed["secure_transport"] != false {
		t.Fatalf("secure_transport = %v, want false over plain HTTP", authed["secure_transport"])
	}

	// Authenticated owner via trusted proxy X-Forwarded-Proto: https.
	req = httptest.NewRequest(http.MethodGet, "/api/v1/auth/status", nil)
	req.RemoteAddr = "127.0.0.1:12345"
	req.Header.Set("X-Forwarded-Proto", "https")
	req.Header.Set("Authorization", "Bearer "+token)
	w = httptest.NewRecorder()
	h.ServeHTTP(w, req)
	authed = map[string]any{}
	if err := json.Unmarshal(w.Body.Bytes(), &authed); err != nil {
		t.Fatal(err)
	}
	if authed["secure_transport"] != true {
		t.Fatalf("secure_transport = %v, want true via trusted proxy HTTPS", authed["secure_transport"])
	}

	// Authenticated owner via untrusted remote with spoofed X-Forwarded-Proto: https.
	req = httptest.NewRequest(http.MethodGet, "/api/v1/auth/status", nil)
	req.RemoteAddr = "198.51.100.20:12345"
	req.Header.Set("X-Forwarded-Proto", "https")
	req.Header.Set("Authorization", "Bearer "+token)
	w = httptest.NewRecorder()
	h.ServeHTTP(w, req)
	authed = map[string]any{}
	if err := json.Unmarshal(w.Body.Bytes(), &authed); err != nil {
		t.Fatal(err)
	}
	if authed["secure_transport"] != false {
		t.Fatalf("secure_transport = %v, want false for untrusted proxy", authed["secure_transport"])
	}

	// Authenticated owner over direct TLS.
	req = httptest.NewRequest(http.MethodGet, "/api/v1/auth/status", nil)
	req.TLS = &tls.ConnectionState{}
	req.Header.Set("Authorization", "Bearer "+token)
	w = httptest.NewRecorder()
	h.ServeHTTP(w, req)
	authed = map[string]any{}
	if err := json.Unmarshal(w.Body.Bytes(), &authed); err != nil {
		t.Fatal(err)
	}
	if authed["secure_transport"] != true {
		t.Fatalf("secure_transport = %v, want true over direct TLS", authed["secure_transport"])
	}

	// Ephemeral JWT secret reports jwt_secret_persistent = false.
	_, hEph, tokEph := openIdentityWithOptions(t, Options{JWTSecretPersistent: false})
	req = httptest.NewRequest(http.MethodGet, "/api/v1/auth/status", nil)
	req.Header.Set("Authorization", "Bearer "+tokEph)
	w = httptest.NewRecorder()
	hEph.ServeHTTP(w, req)
	authed = map[string]any{}
	if err := json.Unmarshal(w.Body.Bytes(), &authed); err != nil {
		t.Fatal(err)
	}
	if authed["jwt_secret_persistent"] != false {
		t.Fatalf("jwt_secret_persistent = %v, want false", authed["jwt_secret_persistent"])
	}
}

func TestPasswordOver72BytesReturnsClearError(t *testing.T) {
	d, err := db.Open(filepath.Join(t.TempDir(), "pw.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { d.Close() })
	gin.SetMode(gin.TestMode)
	r := gin.New()
	Register(httpx.API{RouterGroup: r.Group("/api/v1"), DB: d}, testDeviceKey, auth.NewLimiter(10, time.Minute))

	// 25 Chinese characters = 75 UTF-8 bytes (> 72).
	longUTF8 := strings.Repeat("密", 25)
	initBody, _ := json.Marshal(map[string]string{
		"username": "sky",
		"password": longUTF8,
	})
	w := deviceRequest(r, http.MethodPost, "init", string(initBody), "", nil)
	if w.Code != http.StatusBadRequest {
		t.Fatalf("init HTTP %d, want 400: %s", w.Code, w.Body.String())
	}
	if !strings.Contains(w.Body.String(), "密码长度不能超过 72 字节") {
		t.Fatalf("expected clear 72-byte message, got %s", w.Body.String())
	}

	// Valid init, then try changing password to 73 ASCII bytes.
	w = deviceRequest(r, http.MethodPost, "init", deviceLogin, "", nil)
	token := deviceToken(t, w, http.StatusCreated)

	changeBody, _ := json.Marshal(map[string]string{
		"current_password": "random-fixture",
		"new_password":     strings.Repeat("a", 73),
	})
	w = deviceRequest(r, http.MethodPost, "password", string(changeBody), token, nil)
	if w.Code != http.StatusBadRequest {
		t.Fatalf("password change HTTP %d, want 400: %s", w.Code, w.Body.String())
	}
	if !strings.Contains(w.Body.String(), "密码长度不能超过 72 字节") {
		t.Fatalf("expected clear 72-byte message on change, got %s", w.Body.String())
	}
}
