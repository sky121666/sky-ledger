package main

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"sky-ledger/internal/platform/config"
	"sky-ledger/internal/platform/db"
)

type bookTest struct {
	*fixture
	root *db.DB
	cfg  config.Config
	stop func()
	ids  []string
}

func setupBooks(t *testing.T) *bookTest {
	t.Helper()
	opts := db.Options{Driver: db.DriverSQLite, Path: t.TempDir() + "/ledger.db"}
	if dsn := os.Getenv("LEDGER_TEST_POSTGRES_DSN"); dsn != "" {
		opts = db.Options{Driver: db.DriverPostgres, DSN: dsn}
	}
	d, err := db.OpenWithOptions(opts)
	if err != nil {
		t.Fatal(err)
	}
	s := &bookTest{fixture: &fixture{t: t}, root: d, cfg: config.Config{Mode: "test", Secret: "test-books-secret"}}
	t.Cleanup(func() {
		if s.stop != nil {
			s.stop()
		}
		if d.Driver() == db.DriverPostgres {
			for _, id := range s.ids {
				schema, err := db.BookPostgresSchema(id)
				if err != nil {
					t.Error(err)
					continue
				}
				if _, err := d.RW.Exec("drop schema " + schema + " cascade"); err != nil {
					t.Error(err)
				}
			}
		}
		_ = d.Close()
	})
	if d.Driver() == db.DriverPostgres {
		if _, err = d.RW.Exec(db.TruncateAllPostgresSQL()); err != nil {
			t.Fatal(err)
		}
	}
	s.r, s.stop = setupRouter(d, s.cfg)
	s.token = Str(s.create("/auth/init", object{"username": "Owner", "password": "abcdef"})["token"])
	return s
}

func (s *bookTest) createBook(kind string) (string, *fixture) {
	s.t.Helper()
	b := s.create("/books", object{"name": "  " + kind + "  ", "kind": kind})
	eq(s.t, b["name"], kind)
	eq(s.t, b["role"], "owner")
	id := Str(b["id"])
	if _, err := db.BookPostgresSchema(id); err != nil {
		s.t.Fatal(err)
	}
	s.ids = append(s.ids, id)
	return id, s.as(id, s.token, "1")
}

func (s *bookTest) as(id, token, user string) *fixture {
	return &fixture{t: s.t, token: token, r: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if id != "" {
			r.Header.Set("X-Book-ID", id)
		}
		if user != "" {
			r.Header.Set("X-Expected-User", user)
		}
		s.r.ServeHTTP(w, r)
	})}
}

func TestBooksConcurrentIsolation(t *testing.T) {
	allowParallel(t)
	s := setupBooks(t)
	eq(t, len(rows(s.get("/books"))), 1)
	eq(t, s.get("/books")["current_id"], "main")
	s.request("POST", "/books", object{"name": "   ", "kind": "other"}, 400, "")
	s.request("POST", "/books", object{"name": "账本", "kind": "invalid"}, 400, "")
	s.as("", "", "").request("POST", "/books", object{}, 401, "")
	s.as("../main", s.token, "1").request("POST", "/accounts", object{}, 404, "")
	all := []*fixture{s.fixture}
	for _, kind := range []string{"family", "work", "personal", "other"} {
		id, f := s.createBook(kind)
		all = append(all, f)
		eq(t, f.get("/books")["current_id"], id)
		eq(t, f.get("/auth/profile")["username"], "Owner")
		eq(t, len(rows(f.get("/accounts"))), 0)
		eq(t, f.get("/transactions")["total"], 0)
	}
	eq(t, len(rows(s.get("/books"))), len(all))
	const n = 6
	var wg sync.WaitGroup
	fail := make(chan string, len(all)*n)
	for i, f := range all {
		f.account("cash", 1000)
		for j := range n {
			wg.Go(func() {
				// Every book deliberately reuses account IDs and request keys.
				req := httptest.NewRequest("POST", "/api/v1/transactions", strings.NewReader(JSON(tx("expense", int64(i+1), "2026-03-02"))))
				req.Header.Set("Authorization", "Bearer "+s.token)
				req.Header.Set("Idempotency-Key", fmt.Sprintf("same-key-%d", j))
				w := httptest.NewRecorder()
				f.r.ServeHTTP(w, req)
				if w.Code != 201 {
					fail <- fmt.Sprintf("book %d request %d failed (%d): %s", i, j, w.Code, w.Body.String())
				}
			})
		}
	}
	wg.Wait()
	close(fail)
	for msg := range fail {
		t.Error(msg)
	}
	for i, f := range all {
		eq(t, f.get("/transactions")["total"], n)
		eq(t, rows(f.get("/accounts"))[0].(object)["balance_cents"], 1000-n*(i+1))
		eq(t, f.get("/widgets/bundle?month=2026-03")["month_expense_cents"], n*(i+1))
	}
	prefs := all[1].get("/auth/preferences")
	prefs["brand_title"] = "独立家庭"
	all[1].request("PUT", "/auth/preferences", prefs, 200, "")
	eq(t, s.get("/auth/preferences")["brand_title"], "sky账本")
	eq(t, all[1].get("/auth/preferences")["brand_title"], "独立家庭")
	s.stop()
	s.r, s.stop = setupRouter(s.root, s.cfg)
	eq(t, all[1].get("/auth/preferences")["brand_title"], "独立家庭")
	eq(t, all[2].get("/transactions")["total"], n)
}

func TestBooksDirectJobsAndRestore(t *testing.T) {
	allowParallel(t)
	s := setupBooks(t)
	id, family := s.createBook("family")
	_, work := s.createBook("work")
	s.account("cash", 123)
	family.account("cash", 1000)
	work.account("cash", 2000)
	today := time.Now().Format(time.DateOnly)
	for _, f := range []*fixture{s.fixture, family, work} {
		rule := tx("expense", 10, today)
		rule["name"], rule["frequency"], rule["next_run_on"], rule["auto_enabled"] = "早餐", "daily", today, true
		f.create("/recurring", rule)
	}
	eq(t, family.request("POST", "/recurring/run-due", object{}, 200, "")["executed"], 1)
	eq(t, family.get("/transactions")["total"], 1)
	eq(t, s.get("/transactions")["total"], 0)
	eq(t, work.get("/transactions")["total"], 0)
	hook := Str(family.create("/webhooks/tokens", object{"name": "家用", "default_account_id": 1})["token"])
	s.as("", hook, "").request("POST", "/webhooks/quick-record", object{"amount_cents": 10}, 401, "")
	s.as(id, hook, "").create("/webhooks/quick-record", object{"amount_cents": 10})
	eq(t, family.get("/transactions")["total"], 2)
	eq(t, s.get("/transactions")["total"], 0)
	family.create("/books/invites", object{"name": "家人", "role": "viewer"})
	snap := family.get("/backup/export")
	eq(t, snap["book_id"], id)
	for _, key := range []string{"book_members", "books", "auth_sessions", "users"} {
		if _, ok := snap["data"].(object)[key]; ok {
			t.Errorf("backup exposed %s", key)
		}
	}
	work.request("POST", "/backup/restore", snap, 400, "")
	s.request("POST", "/backup/restore", snap, 400, "")
	family.request("POST", "/backup/restore", s.get("/backup/export"), 400, "")
	family.request("POST", "/backup/clear-data", object{}, 200, "")
	eq(t, family.get("/transactions")["total"], 0)
	eq(t, len(rows(family.get("/books/members"))), 1)
	family.request("POST", "/backup/restore", snap, 200, "")
	eq(t, family.get("/transactions")["total"], 2)
	eq(t, rows(work.get("/accounts"))[0].(object)["balance_cents"], 2000)
	eq(t, rows(s.get("/accounts"))[0].(object)["balance_cents"], 123)
	s.request("POST", "/backup/clear-data", object{}, 200, "")
	eq(t, len(rows(family.get("/books/members"))), 1)
	eq(t, len(rows(s.get("/books"))), 3)
	eq(t, family.get("/transactions")["total"], 2)
}

func TestBooksResumeWorkersWithoutTraffic(t *testing.T) {
	allowParallel(t)
	s := setupBooks(t)
	id, family := s.createBook("family")
	family.account("cash", 100)
	s.account("cash", 222)
	today := time.Now().Format(time.DateOnly)
	rule := tx("expense", 13, today)
	rule["name"], rule["frequency"], rule["next_run_on"], rule["auto_enabled"] = "早餐", "daily", today, true
	family.create("/recurring", rule)
	s.stop()
	s.stop = nil
	// Open a separate observer. No HTTP request selects a book after restart.
	child, err := db.OpenBook(t.Context(), s.root, id, false)
	if err != nil {
		t.Fatal(err)
	}
	defer child.Close()
	if _, err := child.RW.Exec(`insert into notification_jobs(event_key,event,title,body,next_attempt_at,created_at,updated_at)
		values('worker-check','budget_alert','测试','测试','','','')`); err != nil {
		t.Fatal(err)
	}
	background := newBookHub(s.root, "", true)
	defer background.close()
	deadline := time.Now().Add(10 * time.Second)
	for {
		var got, pending int
		if err = child.RO.QueryRow("select balance_cents,(select count(*) from notification_jobs where event_key='worker-check') from accounts where id=1").Scan(&got, &pending); err != nil {
			t.Fatal(err)
		}
		if got == 87 && pending == 0 {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("child scheduler did not run: balance=%d pending=%d", got, pending)
		}
		time.Sleep(50 * time.Millisecond)
	}
	var balance int
	if err := s.root.RO.QueryRow("select balance_cents from accounts where id=1").Scan(&balance); err != nil {
		t.Fatal(err)
	}
	eq(t, balance, 222)
}

func TestBooksHeaderAndMissingStore(t *testing.T) {
	allowParallel(t)
	s := setupBooks(t)
	s.account("cash", 100)
	const missing = "11223344556677889900112233445566"
	if _, err := s.root.RW.Exec("insert into books(id,name,kind,created_at) values(?,'缺失账本','work','')", missing); err != nil {
		t.Fatal(err)
	}
	s.as(missing, s.token, "1").request("POST", "/transactions", tx("income", 99, "2026-03-05"), 500, "")
	eq(t, s.get("/transactions")["total"], 0)
	req := httptest.NewRequest("POST", "/api/v1/transactions", strings.NewReader(JSON(tx("income", 99, "2026-03-05"))))
	req.Header.Set("Authorization", "Bearer "+s.token)
	req.Header.Add("X-Book-ID", "main")
	req.Header.Add("X-Book-ID", missing)
	w := httptest.NewRecorder()
	s.r.ServeHTTP(w, req)
	eq(t, w.Code, 400)
	eq(t, s.get("/transactions")["total"], 0)
}
