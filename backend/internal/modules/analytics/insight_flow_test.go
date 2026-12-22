package analytics

import (
	"encoding/json"
	"fmt"
	"math"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"sky-ledger/internal/modules/ai"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/httpx"
)

type insightFixture struct {
	t *testing.T
	d *db.DB
	g *gin.Engine
}

func insightsAt(t *testing.T, today string) *insightFixture {
	t.Helper()
	d, err := db.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { d.Close() })
	now, err := time.Parse(time.DateOnly, today)
	if err != nil {
		t.Fatal(err)
	}
	g := gin.New()
	api := httpx.API{RouterGroup: g.Group("/api/v1"), DB: d, Scope: func(c *httpx.C) error { c.Now = now; return nil }}
	Register(api)
	ai.Register(api)
	f := &insightFixture{t, d, g}
	f.sql("insert into accounts(id,name,type) values(1,'工资卡','bank'),(2,'钱包','wallet'),(3,'信用卡','credit')")
	f.sql("insert into categories(id,name,type) values(1,'餐饮','expense'),(2,'交通','expense'),(3,'工资','income')")
	return f
}

func (f *insightFixture) sql(stmt string, args ...any) {
	f.t.Helper()
	if _, err := f.d.RW.Exec(stmt, args...); err != nil {
		f.t.Fatalf("SQL %s: %v", stmt, err)
	}
}

func (f *insightFixture) request(path, body string, status int, result any) {
	f.t.Helper()
	method := "GET"
	if body != "" {
		method = "POST"
	}
	w := httptest.NewRecorder()
	f.g.ServeHTTP(w, httptest.NewRequest(method, "/api/v1/"+path, strings.NewReader(body)))
	if w.Code != status {
		f.t.Fatalf("%s: %d %s", path, w.Code, w.Body.String())
	}
	if result != nil {
		if err := json.Unmarshal(w.Body.Bytes(), result); err != nil {
			f.t.Fatal(err)
		}
	}
}

func (f *insightFixture) post(id int, date, remark string, cents int, category int) {
	f.t.Helper()
	f.sql(`insert into transactions(id,occurred_on,remark,amount_cents,category_id,account_id,type,created_at,updated_at)
	values(?,?,?,?,?,1,'expense','','')`, id, date, remark, cents, category)
}

func (f *insightFixture) subscription(name, frequency, date string, amount int) {
	f.t.Helper()
	f.sql(`insert into subscriptions(name,name_key,amount_cents,frequency,anchor_on,client_key,status,version,reminder_days)
	values(?,?,?,?,?,?,'active',1,1)`, name, strings.ToLower(name), amount, frequency, date, "test-client-key-"+name)
}

func TestInsightQuestionToLocalAnswerAndMonthlyReport(t *testing.T) {
	f := insightsAt(t, "2024-03-15")
	f.post(1, "2024-02-20", "外卖", 1001, 1)
	f.sql("update transactions set tags='[\"加班\"]' where id=1")
	f.sql("insert into transaction_splits(transaction_id,category_id,amount_cents) values(1,1,601),(1,2,400)")
	f.sql(`insert into transactions(id,occurred_on,remark,type,amount_cents,account_id,refund_of_id,created_at,updated_at) values
	(2,'2024-02-25','退餐','income',100,1,1,'',''),
	(3,'2024-03-02','退款','income',901,1,1,'',''),
	(4,'2024-02-05','工资','income',9999,1,null,'','')`)
	f.sql("insert into transactions(type,amount_cents,account_id,to_account_id,occurred_on,created_at,updated_at) values('transfer',222,1,2,'2024-02-14','','')")
	f.post(6, "2024-02-24", "外卖", 8888, 1)
	f.sql("update transactions set exclude_from_stats=1 where id=6")
	f.post(7, "2024-01-31", "打车", 99, 2)
	f.post(8, "2023-02-28", "面包", 45, 1)
	f.sql("insert into budgets(month,limit_cents,category_id) values('2024-02',800,null),('2024-02',500,1)")
	for _, tc := range []struct {
		question, match        string
		amount, count, refunds int64
	}{
		{"上个月外卖花了多少钱？", "keyword", 901, 1, 1},
		{"上个月加班支出", "keyword", 901, 1, 1},
		{"上个月餐饮支出", "category", 541, 1, 1},
		{"上个月交通支出", "category", 360, 1, 1},
		{"上个月收入", "all", 9999, 1, 0},
		{"上个月结余", "all", 9098, 2, 1},
		{"本月餐饮支出", "category", -541, 0, 1},
		{"本月交通支出", "category", -360, 0, 1},
		{"本月外卖支出", "keyword", -901, 0, 1},
		{"本月咖啡支出", "keyword", 0, 0, 0},
	} {
		var parsed struct {
			Source string          `json:"source"`
			Intent json.RawMessage `json:"intent"`
		}
		f.request("ai/insight-intent", fmt.Sprintf(`{"question":"%s"}`, tc.question), 200, &parsed)
		var out insightAnswer
		f.request("analytics/insights/query", string(parsed.Intent), 200, &out)
		if parsed.Source != "local" || out.Match != tc.match || out.AmountCents != tc.amount || out.TxCount != tc.count || out.RefundCount != tc.refunds || int64(len(out.Items)) != tc.count+tc.refunds {
			t.Errorf("%s => %#v", tc.question, out)
		}
	}
	var report monthInsights
	f.request("analytics/insights?month=2024-02", "", 200, &report)
	if report.Current.EndOn != "2024-02-29" || report.Previous.EndOn != "2024-01-31" || report.Current.ExpenseCents != 901 || report.Current.BalanceCents != 9098 || report.Current.TxCount != 2 || report.Current.RefundCount != 1 || report.LastYear.ExpenseCents != 45 || report.Previous.ExpenseCents != 99 || report.LimitCents != 800 || len(report.Categories) != 2 || report.Categories[0].LimitCents != 500 || report.Categories[0].ExpenseCents != 541 || report.Categories[1].ChangeCents != 261 {
		t.Fatal(report)
	}
	f.request("analytics/insights", "", 200, &report)
	if report.Current.ExpenseCents != -901 || report.Current.TxCount != 0 || report.Previous.EndOn != "2024-02-15" || report.LastYear.EndOn != "2023-03-15" || report.Previous.ExpenseCents != 0 || report.Previous.IncomeCents != 9999 {
		t.Fatal(report)
	}
}

func TestInsightAnomaliesAndFixedCosts(t *testing.T) {
	f := insightsAt(t, "2024-03-31")
	f.subscription("月刊", "monthly", "2024-01-10", 100)
	for i := 1; i <= 5; i++ {
		f.post(i, "2024-02-10", fmt.Sprintf("日常%d", i), 100, 1)
	}
	f.post(6, "2024-02-11", "月刊", 100, 1)
	f.post(7, "2024-03-11", "月刊", 150, 1)
	f.post(8, "2024-03-12", "面包", 100, 1)
	f.post(9, "2024-03-12", "面包", 100, 1)
	f.post(10, "2024-03-13", "车票", 300, 2)
	f.post(11, "2024-03-15", "可忽略", 100, 1)
	f.post(12, "2024-03-15", "可忽略", 100, 1)
	f.sql("insert into duplicate_ignore_rules(type,amount_cents,remark,created_at) values('expense',100,'可忽略','')")
	f.sql("insert into transactions(occurred_on,type,amount_cents,account_id,refund_of_id,created_at,updated_at) values('2024-03-16','income',30,1,7,'','')")
	var report monthInsights
	f.request("analytics/insights", "", 200, &report)
	if report.SampleCount != 6 || report.FixedCents != 120 || report.FixedCount != 1 || len(report.Alerts) != 3 || report.AlertCount != 3 {
		t.Fatal(report)
	}
	for i, kind := range []string{"large", "duplicate", "price_rise"} {
		a := report.Alerts[i]
		if a.Kind != kind || a.ReferenceCents != 100 || a.ReferenceID != []int64{0, 8, 6}[i] {
			t.Error(a)
		}
	}
}

func TestInsightEmptyValidationAndOverflow(t *testing.T) {
	f := insightsAt(t, "2025-01-22")
	for _, m := range []string{"2025-02", "2024-13", "2025-01&month=2025-01", "0000-02"} {
		f.request("analytics/insights?month="+m, "", 400, nil)
	}
	for _, s := range []string{
		`{"start_on":"2024-01-01","end_on":"2025-01-01","metric":"expense"}`,
		`{"start_on":"2025-01-01","end_on":"2025-02-01","metric":"expense"}`,
		`{"start_on":"2025-01-01","end_on":"2025-01-01","metric":"delete"}`,
		`{"start_on":"2025-01-01","end_on":"2025-01-01","metric":"income","sql":"delete from accounts"}`,
	} {
		f.request("analytics/insights/query", s, 400, nil)
	}
	var report monthInsights
	f.request("analytics/insights", "", 200, &report)
	if report.Alerts == nil || report.Categories == nil || report.Current.TxCount != 0 {
		t.Fatal(report)
	}
	f.post(1, "2025-01-01", "测试", math.MaxInt64, 1)
	f.post(2, "2025-01-02", "测试", 1, 1)
	f.request("analytics/insights", "", 400, nil)
	f.request("analytics/insights/query", `{"start_on":"2025-01-01","end_on":"2025-01-02","metric":"expense"}`, 400, nil)
}
