package ledger

import (
	"bytes"
	"encoding/json"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/httpx"
)

type ruleJSON map[string]any

type recurringFixture struct {
	t *testing.T
	d *db.DB
	r *gin.Engine
}

func newRecurringFixture(t *testing.T) recurringFixture {
	t.Helper()
	d, err := db.Open(t.TempDir() + "/test.db")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { d.Close() })
	if _, err := d.RW.Exec("insert into accounts(name,type,initial_balance_cents,balance_cents) values('储蓄卡','bank',50000,50000)"); err != nil {
		t.Fatal(err)
	}
	r := gin.New()
	Register(httpx.API{RouterGroup: r.Group(""), DB: d})
	return recurringFixture{t, d, r}
}

func (f recurringFixture) send(method, path string, body ruleJSON) *httptest.ResponseRecorder {
	raw, _ := json.Marshal(body)
	w := httptest.NewRecorder()
	f.r.ServeHTTP(w, httptest.NewRequest(method, path, bytes.NewReader(raw)))
	return w
}

func (f recurringFixture) call(method, path string, body ruleJSON, status int) ruleJSON {
	f.t.Helper()
	w := f.send(method, path, body)
	var out ruleJSON
	if w.Code != status || json.Unmarshal(w.Body.Bytes(), &out) != nil {
		f.t.Fatalf("%s %s got %d %s, want %d", method, path, w.Code, w.Body.String(), status)
	}
	return out
}

func (f recurringFixture) create(first, freq string, enabled bool) ruleJSON {
	f.t.Helper()
	return f.call("POST", "/recurring", ruleJSON{"name": "房租", "type": "expense", "amount_cents": 10000, "account_id": 1,
		"occurred_on": first, "next_run_on": first, "frequency": freq, "auto_enabled": enabled}, 201)
}

func (f recurringFixture) checkLedger(n, balance int) {
	f.t.Helper()
	var count, got int
	if err := f.d.RO.QueryRow("select (select count(*) from transactions), balance_cents from accounts where id=1").Scan(&count, &got); err != nil {
		f.t.Fatal(err)
	}
	if count != n || balance != got {
		f.t.Fatalf("got %d entries, balance %d cents, want %d and %d", count, got, n, balance)
	}
}

func TestRecurringLegacyResume(t *testing.T) {
	f := newRecurringFixture(t)
	now := time.Now()
	month := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, now.Location())
	row := f.create(month.AddDate(0, -1, 0).Format(time.DateOnly), "monthly", false)
	if n := f.call("POST", "/recurring/run-due", ruleJSON{}, 200)["executed"]; n != float64(0) {
		t.Fatalf("paused: executed %v", n)
	}
	resumed := f.call("PUT", "/recurring/1", ruleJSON{"auto_enabled": true}, 200)
	if n := f.call("POST", "/recurring/run-due", ruleJSON{}, 200)["executed"]; n != float64(0) {
		t.Fatalf("silent entries after resume: %v", n)
	}
	if resumed["next_run_on"] != month.AddDate(0, 1, 0).Format(time.DateOnly) || resumed["last_run_on"] != nil {
		t.Fatal(resumed)
	}
	for _, enabled := range []bool{false, true, true} {
		row["auto_enabled"] = enabled
		f.call("PUT", "/recurring/1", row, 200)
		f.call("POST", "/recurring/run-due", ruleJSON{}, 200)
	}
	f.checkLedger(0, 50000)
}

func TestRecurringRaceRunDue(t *testing.T) {
	f := newRecurringFixture(t)
	now := time.Now()
	f.create(now.Format(time.DateOnly), "daily", true)
	var wg sync.WaitGroup
	start := make(chan struct{})
	ctx := t.Context()
	for range 8 {
		wg.Go(func() {
			<-start
			if _, err := RunDueRecurring(ctx, f.d, now); err != nil {
				t.Error(err)
			}
		})
	}
	close(start)
	wg.Wait()
	f.checkLedger(1, 40000)
}

func TestRecurringPreviewAndSelectiveResume(t *testing.T) {
	f := newRecurringFixture(t)
	now := time.Now()
	day := func(n int) string { return now.AddDate(0, 0, n).Format(time.DateOnly) }
	f.create(day(-2), "daily", false)
	f.call("POST", "/recurring/1/execute", ruleJSON{}, 200)
	p := f.call("GET", "/recurring/1/resume-preview", nil, 200)
	if p["total"] != float64(3) || p["next_run_on"] != day(1) || p["preview_token"] == "" {
		t.Fatal(p)
	}
	for i, raw := range p["items"].([]any) {
		row := raw.(map[string]any)
		if row["occurred_on"] != day(i-2) || row["amount_cents"] != float64(10000) || row["possible_duplicate"] != (i == 2) {
			t.Fatal(row)
		}
	}
	f.checkLedger(1, 40000)
	req := ruleJSON{"preview_token": p["preview_token"]}
	for _, dates := range [][]string{{day(-1), day(-1)}, {day(-1), day(1)}, {day(-3)}, {"bogus"}} {
		req["dates"] = dates
		f.call("POST", "/recurring/1/resume", req, 400)
	}
	f.checkLedger(1, 40000)
	req["dates"] = []string{day(-2)}
	result := f.call("POST", "/recurring/1/resume", req, 200)
	if result["executed"] != float64(1) || result["next_run_on"] != day(1) {
		t.Fatal(result)
	}
	f.call("POST", "/recurring/1/resume", req, 409)
	f.call("POST", "/recurring/run-due", ruleJSON{}, 200)
	f.checkLedger(2, 30000)
	row := f.call("GET", "/recurring", nil, 200)["items"].([]any)[0].(map[string]any)
	if row["last_run_on"] != day(-2) || row["auto_enabled"] != true {
		t.Fatal(row)
	}
	var date string
	if err := f.d.RO.QueryRow("select occurred_on from transactions order by id desc limit 1").Scan(&date); err != nil || date != day(-2) {
		t.Fatalf("bad selected date: %q, %v", date, err)
	}
}

func TestRecurringPreviewConflict(t *testing.T) {
	f := newRecurringFixture(t)
	today := time.Now().Format(time.DateOnly)
	f.create(today, "weekly", false)
	preview := func() ruleJSON {
		p := f.call("GET", "/recurring/1/resume-preview", nil, 200)
		return ruleJSON{"preview_token": p["preview_token"], "dates": []string{today}}
	}
	req := preview()
	f.call("PUT", "/recurring/1", ruleJSON{"amount_cents": 1350}, 200)
	f.call("POST", "/recurring/1/resume", req, 409)
	req = preview()
	f.call("POST", "/transactions", ruleJSON{"occurred_on": today, "account_id": 1, "type": "expense", "amount_cents": 1350}, 201)
	f.call("POST", "/recurring/1/resume", req, 409)
	f.checkLedger(1, 48650)
	req = preview()
	req["dates"] = []string{}
	out := f.call("POST", "/recurring/1/resume", req, 200)
	if out["executed"] != float64(0) || out["next_run_on"] != time.Now().AddDate(0, 0, 7).Format(time.DateOnly) {
		t.Fatal(out)
	}
	f.call("POST", "/recurring/run-due", ruleJSON{}, 200)
	f.checkLedger(1, 48650)
}

func TestRecurringPreviewLongPause(t *testing.T) {
	f := newRecurringFixture(t)
	now := time.Now()
	f.create(now.AddDate(0, 0, -125).Format(time.DateOnly), "daily", false)
	p := f.call("GET", "/recurring/1/resume-preview?page=3", nil, 200)
	if p["total"] != float64(126) || len(p["items"].([]any)) != 6 || p["next_run_on"] != now.AddDate(0, 0, 1).Format(time.DateOnly) {
		t.Fatal(p)
	}
	result := f.call("PUT", "/recurring/1", ruleJSON{"auto_enabled": true}, 200)
	if result["next_run_on"] != p["next_run_on"] {
		t.Fatal(result)
	}
	f.call("POST", "/recurring/run-due", ruleJSON{}, 200)
	f.checkLedger(0, 50000)
}

func TestRecurringMonthEndAndYearBoundary(t *testing.T) {
	s, err := newRecurringSchedule("2023-12-31", "monthly", 31)
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		today string
		count int
		next  string
	}{
		{"2023-12-30", 0, "2023-12-31"},
		{"2023-12-31", 1, "2024-01-31"},
		{"2024-02-28", 2, "2024-02-29"},
		{"2024-02-29", 3, "2024-03-31"},
		{"2024-04-30", 5, "2024-05-31"},
		{"2025-02-28", 15, "2025-03-31"},
	} {
		n := s.through(tc.today)
		if n != tc.count || s.at(n) != tc.next {
			t.Errorf("%s: got %d due, next %s", tc.today, n, s.at(n))
		}
	}
	f := newRecurringFixture(t)
	f.create("2024-01-31", "monthly", false)
	p := f.call("GET", "/recurring/1/resume-preview", nil, 200)
	for i, day := range []string{"2024-01-31", "2024-02-29", "2024-03-31"} {
		if date := p["items"].([]any)[i].(map[string]any)["occurred_on"]; date != day {
			t.Fatalf("got %s, want %s", date, day)
		}
	}
	req := ruleJSON{"preview_token": p["preview_token"], "dates": []string{"2024-03-29"}}
	f.call("POST", "/recurring/1/resume", req, 400)
	req["dates"] = []string{"2024-03-31", "2024-01-31"}
	f.call("POST", "/recurring/1/resume", req, 200)
	f.call("POST", "/recurring/run-due", ruleJSON{}, 200)
	f.checkLedger(2, 30000)
	row := f.call("GET", "/recurring", nil, 200)["items"].([]any)[0].(map[string]any)
	if row["last_run_on"] != "2024-03-31" || row["next_run_on"] != p["next_run_on"] {
		t.Fatal(row)
	}
}

func TestRecurringConcurrentResume(t *testing.T) {
	f := newRecurringFixture(t)
	now := time.Now()
	today := now.Format(time.DateOnly)
	f.create(today, "daily", false)
	p := f.call("GET", "/recurring/1/resume-preview", nil, 200)
	req := ruleJSON{"preview_token": p["preview_token"], "dates": []string{today}}
	start := make(chan struct{})
	status := make(chan int, 8)
	var wg sync.WaitGroup
	for range 8 {
		wg.Go(func() {
			<-start
			status <- f.send("POST", "/recurring/1/resume", req).Code
		})
		wg.Go(func() {
			<-start
			if n, err := RunDueRecurring(t.Context(), f.d, now); err != nil || n != 0 {
				t.Errorf("run due: %d, %v", n, err)
			}
		})
	}
	close(start)
	wg.Wait()
	close(status)
	counts := map[int]int{}
	for code := range status {
		counts[code]++
	}
	if counts[200] != 1 || counts[409] != 7 {
		t.Fatal(counts)
	}
	f.checkLedger(1, 40000)
}

func TestRecurringResumeRollback(t *testing.T) {
	f := newRecurringFixture(t)
	if _, err := f.d.RW.Exec("update accounts set type='credit', initial_balance_cents=15000,balance_cents=15000"); err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	yesterday, today := now.AddDate(0, 0, -1).Format(time.DateOnly), now.Format(time.DateOnly)
	f.create(yesterday, "daily", false)
	f.call("PUT", "/recurring/1", ruleJSON{"type": "income"}, 200)
	p := f.call("GET", "/recurring/1/resume-preview", nil, 200)
	req := ruleJSON{"preview_token": p["preview_token"], "dates": []string{yesterday, today}}
	// The first payment is valid, the second would push debt below zero.
	f.call("POST", "/recurring/1/resume", req, 400)
	f.checkLedger(0, 15000)
	req["dates"] = []string{yesterday}
	f.call("POST", "/recurring/1/resume", req, 200)
	f.checkLedger(1, 5000)
}

func TestRecurringDuplicateTransferDirection(t *testing.T) {
	f := newRecurringFixture(t)
	if _, err := f.d.RW.Exec("insert into accounts(name,type) values('A','bank'),('B','bank')"); err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	yesterday := now.AddDate(0, 0, -1).Format(time.DateOnly)
	f.create(yesterday, "daily", false)
	f.call("PUT", "/recurring/1", ruleJSON{"type": "transfer", "to_account_id": 2}, 200)
	f.call("POST", "/recurring/1/execute", ruleJSON{"occurred_on": yesterday, "to_account_id": 3}, 200)
	f.call("POST", "/recurring/1/execute", ruleJSON{}, 200)
	p := f.call("GET", "/recurring/1/resume-preview", nil, 200)
	items := p["items"].([]any)
	if items[0].(map[string]any)["possible_duplicate"] != false || items[1].(map[string]any)["possible_duplicate"] != true {
		t.Fatal(items)
	}
}

func TestRecurringMissingOccurrenceUsesPlannedAnchor(t *testing.T) {
	f := newRecurringFixture(t)
	f.call("POST", "/recurring", ruleJSON{
		"name": "月末", "account_id": 1, "type": "expense", "amount_cents": 1,
		"frequency": "monthly", "next_run_on": "2024-01-31", "auto_enabled": false,
	}, 201)
	p := f.call("GET", "/recurring/1/resume-preview", nil, 200)
	items := p["items"].([]any)
	if items[1].(map[string]any)["occurred_on"] != "2024-02-29" || items[2].(map[string]any)["occurred_on"] != "2024-03-31" {
		t.Fatal(items[:3])
	}
}

func TestRecurringFutureResume(t *testing.T) {
	f := newRecurringFixture(t)
	future := time.Now().AddDate(0, 0, 10).Format(time.DateOnly)
	f.create(future, "monthly", false)
	p := f.call("GET", "/recurring/1/resume-preview", nil, 200)
	if dest, ok := p["to_account_id"]; !ok || dest != nil || p["next_run_on"] != future || len(p["items"].([]any)) != 0 {
		t.Fatal(p)
	}
	for _, req := range []ruleJSON{{"dates": []string{}}, {"preview_token": p["preview_token"]}, {"preview_token": p["preview_token"], "dates": []string{future}}} {
		f.call("POST", "/recurring/1/resume", req, 400)
	}
	result := f.call("POST", "/recurring/1/resume", ruleJSON{"preview_token": p["preview_token"], "dates": []string{}}, 200)
	if result["next_run_on"] != future {
		t.Fatal(result)
	}
	f.checkLedger(0, 50000)
}
