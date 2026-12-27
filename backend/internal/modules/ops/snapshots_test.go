package ops

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"sky-ledger/internal/modules/identity"
	"sky-ledger/internal/platform/auth"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/httpx"

	"github.com/gin-gonic/gin"
)

type snapshotFixture struct {
	t     *testing.T
	d     *db.DB
	r     *gin.Engine
	token string
	dir   string
}

func makeSnapshotFixture(t *testing.T) *snapshotFixture {
	t.Helper()
	gin.SetMode(gin.TestMode)
	tmpDir := t.TempDir()
	dbPath := filepath.Join(tmpDir, "ledger.db")
	d, err := db.Open(dbPath)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { d.Close() })
	key := auth.Key("snapshot-test-secret-key-0123456789")
	r := gin.New()
	api := httpx.API{RouterGroup: r.Group("/api/v1"), DB: d}
	identity.Register(api, key, auth.NewLimiter(5, time.Minute))
	api.Check = key.Valid
	Register(api)
	f := &snapshotFixture{
		t:   t,
		d:   d,
		r:   r,
		dir: filepath.Join(tmpDir, "snapshots"),
	}
	initRes := f.call(http.MethodPost, "/auth/init", gin.H{"username": "owner", "password": "Password123!"}, 201)
	f.token = initRes["token"].(string)
	return f
}

func (f *snapshotFixture) call(method, path string, body any, wantStatus int) map[string]any {
	f.t.Helper()
	var buf bytes.Buffer
	if body != nil {
		if err := json.NewEncoder(&buf).Encode(body); err != nil {
			f.t.Fatal(err)
		}
	}
	req := httptest.NewRequest(method, "/api/v1"+path, &buf)
	req.Header.Set("Authorization", "Bearer "+f.token)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	rec := httptest.NewRecorder()
	f.r.ServeHTTP(rec, req)
	if rec.Code != wantStatus {
		f.t.Fatalf("%s %s status=%d want=%d body=%s", method, path, rec.Code, wantStatus, rec.Body.String())
	}
	var out map[string]any
	if rec.Body.Len() > 0 {
		if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
			f.t.Fatalf("invalid json: %v body=%s", err, rec.Body.String())
		}
	}
	return out
}

func TestLocalSnapshotsLifecycleAndRollback(t *testing.T) {
	f := makeSnapshotFixture(t)

	// 1. Initial empty list
	res := f.call(http.MethodGet, "/ops/snapshots", nil, 200)
	if res["supported"] != true {
		t.Fatalf("expected supported=true, got %v", res["supported"])
	}
	if items := res["items"].([]any); len(items) != 0 {
		t.Fatalf("expected 0 snapshots, got %d", len(items))
	}

	// 2. Seed initial data and take snapshot
	if _, err := f.d.RW.Exec("insert into accounts(id,name,type,initial_balance_cents,balance_cents) values(1,'现金','cash',50000,50000)"); err != nil {
		t.Fatal(err)
	}
	created := f.call(http.MethodPost, "/ops/snapshots", gin.H{"reason": "before_import"}, 201)
	snapID := created["id"].(string)
	if !strings.HasSuffix(snapID, "-before_import") || created["reason"] != "before_import" {
		t.Fatalf("unexpected snapshot id/reason: %v", created)
	}
	if size := int64(created["size_bytes"].(float64)); size <= 0 {
		t.Fatalf("expected positive snapshot size, got %d", size)
	}

	// 3. Mutate live data after snapshot
	if _, err := f.d.RW.Exec("update accounts set balance_cents=100 where id=1"); err != nil {
		t.Fatal(err)
	}
	if _, err := f.d.RW.Exec("insert into accounts(id,name,type,initial_balance_cents,balance_cents) values(2,'临时卡','bank',999,999)"); err != nil {
		t.Fatal(err)
	}

	// 4. Restore snapshot -> must auto-create pre-restore safety snapshot and roll back data
	restored := f.call(http.MethodPost, "/ops/snapshots/"+snapID+"/restore", nil, 200)
	if restored["ok"] != true {
		t.Fatalf("expected ok=true, got %v", restored)
	}
	safety := restored["safety_snapshot"].(map[string]any)
	safetyID := safety["id"].(string)
	if safety["reason"] != "pre-restore" {
		t.Fatalf("expected safety snapshot reason pre-restore, got %v", safety)
	}

	var count int
	var balance int64
	if err := f.d.RO.QueryRow("select count(*), coalesce(sum(balance_cents),0) from accounts").Scan(&count, &balance); err != nil {
		t.Fatal(err)
	}
	if count != 1 || balance != 50000 {
		t.Fatalf("expected restored count=1 balance=50000, got count=%d balance=%d", count, balance)
	}

	// 5. Auth session must still work and rolling back to safety snapshot restores mutated state
	f.call(http.MethodPost, "/ops/snapshots/"+safetyID+"/restore", nil, 200)
	if err := f.d.RO.QueryRow("select count(*), coalesce(sum(balance_cents),0) from accounts").Scan(&count, &balance); err != nil {
		t.Fatal(err)
	}
	if count != 2 || balance != 1099 {
		t.Fatalf("expected safety rollback count=2 balance=1099, got count=%d balance=%d", count, balance)
	}

	// 6. Delete snapshot
	f.call(http.MethodDelete, "/ops/snapshots/"+snapID, nil, 200)
	f.call(http.MethodDelete, "/ops/snapshots/"+snapID, nil, 404)
}

func TestLocalSnapshotsAutoPruneAndValidation(t *testing.T) {
	f := makeSnapshotFixture(t)

	// Create 12 snapshots -> only 10 most recent kept
	for range 12 {
		f.call(http.MethodPost, "/ops/snapshots", gin.H{"reason": "auto"}, 201)
	}
	res := f.call(http.MethodGet, "/ops/snapshots", nil, 200)
	items := res["items"].([]any)
	if len(items) != maxLocalSnapshots {
		t.Fatalf("expected %d snapshots after prune, got %d", maxLocalSnapshots, len(items))
	}

	// Invalid IDs rejected
	f.call(http.MethodDelete, "/ops/snapshots/not-a-valid-id", nil, 400)
	f.call(http.MethodPost, "/ops/snapshots/not-a-valid-id/restore", nil, 400)

	// Corrupt snapshot rejected
	corruptID := "snap-20260101T000000000Z-corrupt"
	if err := os.WriteFile(filepath.Join(f.dir, corruptID+".db"), []byte("not-sqlite"), 0600); err != nil {
		t.Fatal(err)
	}
	f.call(http.MethodPost, "/ops/snapshots/"+corruptID+"/restore", nil, 400)
}

func TestLocalSnapshotsPostgresUnsupported(t *testing.T) {
	gin.SetMode(gin.TestMode)
	pgLike := &db.DB{} // Driver() returns "" (!= DriverSQLite)
	r := gin.New()
	api := httpx.API{RouterGroup: r.Group("/api/v1"), DB: pgLike}
	// Bypass auth wrapper by calling handlers directly with a non-SQLite DB.
	c := &httpx.C{DB: pgLike}
	out, err := listSnapshotsHandler(c)
	if err != nil {
		t.Fatalf("expected nil err for non-sqlite list, got %v", err)
	}
	m := out.(gin.H)
	if m["supported"] != false || len(m["items"].([]SnapshotItem)) != 0 {
		t.Fatalf("unexpected non-sqlite list response: %v", m)
	}
	if _, err := createSnapshotHandler(c); err != snapshotUnsupported {
		t.Fatalf("expected 501 snapshotUnsupported on create, got %v", err)
	}
	if _, err := restoreSnapshotHandler(c); err != snapshotUnsupported {
		t.Fatalf("expected 501 snapshotUnsupported on restore, got %v", err)
	}
	if _, err := deleteSnapshotHandler(c); err != snapshotUnsupported {
		t.Fatalf("expected 501 snapshotUnsupported on delete, got %v", err)
	}
	_ = api
}
