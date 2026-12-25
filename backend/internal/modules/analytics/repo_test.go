package analytics

import (
	"database/sql"
	"encoding/json"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/httpx"
)

type counted struct {
	*db.Conn
	calls int
}

func (c *counted) Query(s string, args ...any) (*sql.Rows, error) {
	c.calls++
	return c.Conn.Query(s, args...)
}

func TestTrendQueryCount(t *testing.T) {
	d, e := db.Open(":memory:")
	if e != nil {
		t.Fatal(e)
	}
	defer d.Close()
	for _, n := range []int{7, 31, 12} {
		q := &counted{Conn: d.RO}
		points, e := Trend(q, time.Date(2024, 1, 1, 0, 0, 0, 0, time.UTC), n, n == 12)
		if e != nil || len(points) != n || q.calls != 1 {
			t.Fatalf("points=%d queries=%d err=%v", len(points), q.calls, e)
		}
	}
}

func TestNetWorthQueryCount(t *testing.T) {
	d, e := db.Open(":memory:")
	if e != nil {
		t.Fatal(e)
	}
	defer d.Close()
	for _, tc := range []struct {
		kind  string
		month time.Month
		count int
	}{{"month", time.February, 29}, {"year", time.January, 12}} {
		q := &counted{Conn: d.RO}
		h, e := NetWorthHistory(q, period{kind: tc.kind, start: time.Date(2024, tc.month, 1, 0, 0, 0, 0, time.UTC)})
		if e != nil || len(h.Items) != tc.count || q.calls != 2 {
			t.Fatalf("%s points=%d queries=%d err=%v", tc.kind, len(h.Items), q.calls, e)
		}
	}
}

func analyticsGET(t *testing.T, seed string) func(string, int, any) {
	t.Helper()
	r := gin.New()
	Register(httpx.API{RouterGroup: r.Group("/api/v1"), DB: yearDB(t, seed)})
	return func(path string, status int, out any) {
		t.Helper()
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest("GET", "/api/v1/analytics/"+path, nil))
		if w.Code != status {
			t.Fatalf("%s: got %d, want %d: %s", path, w.Code, status, w.Body)
		}
		if out != nil {
			if err := json.Unmarshal(w.Body.Bytes(), out); err != nil {
				t.Fatal(err)
			}
		}
	}
}

const customSeed = `
insert into accounts(id,name,type) values(1,'钱包','cash');
insert into transactions(id,type,account_id,amount_cents,occurred_on,tags,created_at,updated_at) values
(1,'expense',1,999,'2026-01-28','["出行"]','',''),
(2,'income',1,200,'2026-01-29','[]','',''),
(3,'expense',1,100,'2026-01-30','["出行"]','',''),
(4,'expense',1,50,'2026-01-31','["出行"]','',''),
(5,'expense',1,70,'2026-02-01','["出行"]','',''),
(6,'expense',1,90,'2026-04-05','["出行"]','',''),
(7,'expense',1,999,'2026-04-06','["出行"]','','');
insert into account_logs(account_id,transaction_id,type,delta_cents,occurred_on,created_at)
select account_id,id,type,case when type='expense' then -amount_cents else amount_cents end,occurred_on,'' from transactions;`

func TestCustomAnalytics(t *testing.T) {
	get := analyticsGET(t, customSeed)
	const query = "?period=custom&start=2026-01-31&end=2026-02-01"
	const value = "2026-01-31~2026-02-01"
	var o Overview
	get("overview"+query, 200, &o)
	if o.Period != "custom" || o.Value != value || o.ExpenseCents != 120 || o.PrevIncomeCents != 200 || o.PrevExpenseCents != 100 {
		t.Fatalf("%+v", o)
	}
	for _, op := range []string{"tags", "categories"} {
		var b struct {
			customMeta
			Total int64 `json:"total_cents"`
			Items []Tag `json:"items"`
		}
		get(op+query, 200, &b)
		if b.Period != "custom" || b.Value != value || b.Total != 120 || len(b.Items) != 1 || b.Items[0].TxCount != 2 || (op == "tags" && b.Items[0].Tag != "出行") {
			t.Fatalf("%s %+v", op, b)
		}
	}
	for _, tc := range []struct {
		end         string
		count       int
		first, last string
		expense     int64
	}{
		{"2026-02-01", 2, "2026-01-31", "2026-02-01", 120},
		{"2026-04-02", 62, "2026-01-31", "2026-04-02", 120},
		{"2026-04-03", 4, "2026-01", "2026-04", 120},
		{"2026-04-05", 4, "2026-01", "2026-04", 210},
	} {
		q := "?period=custom&start=2026-01-31&end=" + tc.end
		var trend struct {
			customMeta
			Items []Point `json:"items"`
		}
		var h NetWorthHistoryResult
		get("trend"+q, 200, &trend)
		get("net-worth-history"+q, 200, &h)
		if trend.Period != "custom" || trend.Value != "2026-01-31~"+tc.end || h.Value != trend.Value || h.Period != "custom" || len(trend.Items) != tc.count || len(h.Items) != tc.count || h.StartNetCents != -899 || h.ChangeCents != -tc.expense {
			t.Fatalf("%s trend=%+v history=%+v", q, trend, h)
		}
		if trend.Items[0].Label != tc.first || trend.Items[tc.count-1].Label != tc.last || trend.Items[0].ExpenseCents != 50 || trend.Items[1].ExpenseCents != 70 {
			t.Fatalf("%+v", trend)
		}
		net := h.StartNetCents
		for i, p := range trend.Items {
			net -= p.ExpenseCents
			if p.Label != h.Items[i].Label || net != h.Items[i].NetAssetsCents {
				t.Fatalf("%+v %+v", p, h.Items[i])
			}
		}
		if net != h.EndNetCents || tc.count == 4 && (trend.Items[1].Label != "2026-02" || trend.Items[2].Label != "2026-03") {
			t.Fatalf("%+v", trend)
		}
	}
}

func TestCustomDates(t *testing.T) {
	get := analyticsGET(t, customSeed)
	for _, q := range []string{"", "start=2026-01-01", "start=2026-02-29&end=2026-03-01", "start=2026-01-01&end=bad", "start=2026-01-02&end=2026-01-01", "start=2024-01-01&end=2025-01-01"} {
		get("overview?period=custom&"+q, 400, nil)
	}
	get("overview?period=custom&start=2024-01-01&end=2024-12-31", 200, nil)
	get("trend?period=custom&start=2026-01-31&end=2026-01-31", 200, nil)
}

func TestCategoryTrend(t *testing.T) {
	get := analyticsGET(t, seedYear+"update categories set icon='food' where id=1;")
	var r CategoryTrendResult
	get("category-trend?category_id=1&end_month=2024-01", 200, &r)
	if r.CategoryID == nil || *r.CategoryID != 1 || r.Name != "餐饮" || r.Icon != "food" || r.Type != "expense" || r.Months != 6 || r.EndMonth != "2024-01" || len(r.Items) != 6 || r.TotalCents != 299 || r.AvgCents != 49 ||
		r.Items[0] != (CategoryTrendPoint{"2023-08", 0, 0}) || r.Items[4] != (CategoryTrendPoint{"2023-12", 600, 1}) || r.Items[5] != (CategoryTrendPoint{"2024-01", -301, 0}) {
		t.Fatalf("%+v", r)
	}
	var u CategoryTrendResult
	get("category-trend?category_id=0&months=12&end_month=2025-01", 200, &u)
	if u.CategoryID != nil || u.Name != "未分类" || u.Icon != "" || len(u.Items) != 12 || u.TotalCents != 1900 || u.AvgCents != 158 || u.Items[0] != (CategoryTrendPoint{"2024-02", 0, 0}) || u.Items[10].TxCount != 1 || u.Items[11] != (CategoryTrendPoint{"2025-01", -100, 0}) {
		t.Fatalf("%+v", u)
	}
	var inc CategoryTrendResult
	get("category-trend?category_id=3&type=income&months=12&end_month=2024-12", 200, &inc)
	if inc.TotalCents != 801 || inc.Items[1] != (CategoryTrendPoint{"2024-02", 801, 1}) {
		t.Fatalf("%+v", inc)
	}
	get("category-trend?category_id=999", 404, nil)
	for _, q := range []string{"", "category_id=-1", "category_id=x", "category_id=0&type=transfer", "category_id=1&months=3", "category_id=0&months=x", "category_id=1&end_month=2026-13"} {
		get("category-trend?"+q, 400, nil)
	}
}

func TestNetWorthExcludesLendings(t *testing.T) {
	const seed = `
insert into accounts(id,name,type,initial_balance_cents,balance_cents) values(1,'银行','bank',1000000,1000000);
insert into lendings(direction,counterparty,principal_cents,remaining_cents,status) values
('lent','甲',800000,690000,'open'),
('borrowed','乙',1200000,1100000,'open'),
('lent','丙',500000,500000,'settled');
insert into account_logs(account_id,transaction_id,type,delta_cents,occurred_on,created_at) values
(1,null,'expense',-50000,'2026-12-10','');`
	d := yearDB(t, seed)
	q := &counted{Conn: d.RO}
	h, err := NetWorthHistory(q, period{kind: "month", start: time.Date(2026, time.December, 1, 0, 0, 0, 0, time.UTC)})
	if err != nil {
		t.Fatal(err)
	}
	if q.calls != 2 {
		t.Fatalf("queries=%d, want 2", q.calls)
	}
	// Contract §8: net-worth-history tracks unarchived accounts only (excludes timeless lendings).
	last := h.Items[len(h.Items)-1]
	if h.StartNetCents != 1000000 || last.AssetsCents != 950000 || last.LiabilitiesCents != 0 || last.NetAssetsCents != 950000 || h.EndNetCents != 950000 || h.ChangeCents != -50000 {
		t.Fatalf("start=%d end=%d change=%d last=%+v", h.StartNetCents, h.EndNetCents, h.ChangeCents, last)
	}
}
