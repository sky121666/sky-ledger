package serverapp

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	modsync "sky-ledger/internal/modules/sync"
	"sky-ledger/internal/platform/db"
)

func TestLocalSyncBookStoreRejectsNilResolverForNonMain(t *testing.T) {
	dir := t.TempDir()
	root, err := db.Open(filepath.Join(dir, "root.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = root.Close() })

	eng, err := newLocalSyncEngine(dir, root, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(eng.Close)

	store, release, err := eng.bookStore(context.Background(), "main")
	if err != nil || store != root {
		t.Fatalf("main book should resolve to root, got store=%v err=%v", store, err)
	}
	release()

	if store, _, err := eng.bookStore(context.Background(), "secondary-book-1"); err == nil || store != nil {
		t.Fatalf("non-main book with nil resolver must fail instead of falling back to root, got store=%v err=%v", store, err)
	}
}

func TestEntityIDMapAllExtendedDomains(t *testing.T) {
	domains := []string{
		"accounts", "categories", "tags", "budgets", "transactions",
		"recurring_rules", "templates", "category_rules", "savings_goals",
		"liabilities", "lendings", "card_settings", "inventory_items", "share_plans",
	}
	var m entityIDMap
	for i, d := range domains {
		lid := int64(10 + i)
		rid := int64(100 + i)
		m.bind(d, lid, rid)
		if got, ok := m.remoteID(d, lid); !ok || got != rid {
			t.Fatalf("%s remoteID(%d) = (%d, %v), want (%d, true)", d, lid, got, ok, rid)
		}
		if got, ok := m.localID(d, rid); !ok || got != lid {
			t.Fatalf("%s localID(%d) = (%d, %v), want (%d, true)", d, rid, got, ok, lid)
		}
	}
	cloned := m.clone()
	for i, d := range domains {
		lid := int64(10 + i)
		rid := int64(100 + i)
		if got, ok := cloned.remoteID(d, lid); !ok || got != rid {
			t.Fatalf("cloned %s remoteID = (%d, %v)", d, got, ok)
		}
		m.unbindLocal(d, lid)
		if _, ok := m.remoteID(d, lid); ok {
			t.Fatalf("%s still bound after unbindLocal", d)
		}
	}
	cloned.clear()
	for i, d := range domains {
		if _, ok := cloned.remoteID(d, int64(10+i)); ok {
			t.Fatalf("cleared %s still has entry", d)
		}
	}
}

func TestSendPushBatchRejectsMismatchedResultsAndErrors(t *testing.T) {
	dir := t.TempDir()
	root, err := db.Open(filepath.Join(dir, "root.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = root.Close() })

	var respBody modsync.PushResponse
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(respBody)
	}))
	t.Cleanup(ts.Close)

	eng, err := newLocalSyncEngine(dir, root, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(eng.Close)

	st := localSyncState{RemoteURL: ts.URL, BookID: "main"}
	st.ensure()
	batch := []queuedPushOp{
		{ch: db.SyncChange{Seq: 1, EntityType: "tags", EntityID: 1, Op: "upsert"}, op: modsync.PushOp{OpID: "1"}},
		{ch: db.SyncChange{Seq: 2, EntityType: "tags", EntityID: 2, Op: "upsert"}, op: modsync.PushOp{OpID: "2"}},
	}

	// Mismatched results length must fail.
	respBody = modsync.PushResponse{Results: []modsync.PushOpResult{{OpID: "1", Status: "applied", EntityID: 11}}}
	if _, _, err := eng.sendPushBatch(context.Background(), root, &st, "tok", batch); err == nil {
		t.Fatal("expected error on mismatched push results length")
	}

	// Result with status="error" must fail.
	respBody = modsync.PushResponse{Results: []modsync.PushOpResult{
		{OpID: "1", Status: "applied", EntityID: 11},
		{OpID: "2", Status: "error", Message: "validation failed"},
	}}
	if _, _, err := eng.sendPushBatch(context.Background(), root, &st, "tok", batch); err == nil {
		t.Fatal("expected error when push result has status=error")
	}
}

func TestPullRemoteChangesStopsOnMissingParentEntity(t *testing.T) {
	dir := t.TempDir()
	root, err := db.Open(filepath.Join(dir, "root.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = root.Close() })

	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(modsync.PullResponse{
			BookEpoch: "ep-1",
			NextSeq:   42,
			Changes: []modsync.ChangeItem{{
				Seq:        42,
				EntityType: "transactions",
				EntityID:   99,
				Op:         "upsert",
				Payload:    json.RawMessage(`{"type":"expense","amount_cents":100,"account_id":9999,"occurred_on":"2026-12-20"}`),
			}},
		})
	}))
	t.Cleanup(ts.Close)

	eng, err := newLocalSyncEngine(dir, root, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(eng.Close)

	st := localSyncState{RemoteURL: ts.URL, BookID: "main", LastPulledSeq: 5}
	st.ensure()
	if _, err := eng.pullRemoteChanges(context.Background(), root, &st, "tok"); err == nil {
		t.Fatal("expected error when parent account is missing during pull")
	}
	if st.LastPulledSeq != 5 {
		t.Fatalf("LastPulledSeq must not advance on missing parent: got %d, want 5", st.LastPulledSeq)
	}
}

func TestDoCloudJSONRejectsRedirectAndOversizedResponse(t *testing.T) {
	dir := t.TempDir()
	root, err := db.Open(filepath.Join(dir, "root.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = root.Close() })

	eng, err := newLocalSyncEngine(dir, root, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(eng.Close)

	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/redirect":
			http.Redirect(w, r, "/ok", http.StatusFound)
		case "/huge":
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write(bytes.Repeat([]byte("a"), maxSyncResponseBytes+2))
		default:
			_, _ = w.Write([]byte(`{}`))
		}
	}))
	t.Cleanup(ts.Close)

	st := localSyncState{RemoteURL: ts.URL, BookID: "main"}
	st.ensure()

	if err := eng.doCloudJSON(context.Background(), st, "tok", http.MethodGet, "/redirect", nil, nil); err == nil {
		t.Fatal("expected redirect to be rejected")
	}
	if err := eng.doCloudJSON(context.Background(), st, "tok", http.MethodGet, "/huge", nil, nil); err == nil || !strings.Contains(err.Error(), "8MB") {
		t.Fatalf("expected oversized response error, got %v", err)
	}
}

func TestBookGuardAllowsPublicAuthPair(t *testing.T) {
	ts, _, _ := startCloudInstance(t)

	// Even with a stale member bearer token, /api/v1/auth/pair must reach the
	// public pair handler (returning 401/400 for invalid code, not 403/member block).
	req, err := http.NewRequest(http.MethodPost, ts.URL+"/api/v1/auth/pair", strings.NewReader(`{"code":"invalid-code"}`))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer mb_stale_invalid_token")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var body bytes.Buffer
	_, _ = body.ReadFrom(resp.Body)
	if strings.Contains(body.String(), "成员会话已失效") {
		t.Fatalf("auth/pair was intercepted by member guard: status=%d body=%s", resp.StatusCode, body.String())
	}
}
