package analytics

import (
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

func yearDB(t *testing.T, sql ...string) *db.DB {
	t.Helper()
	d, err := db.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { d.Close() })
	for _, stmt := range sql {
		if _, err := d.RW.Exec(stmt); err != nil {
			t.Fatal(err)
		}
	}
	return d
}

func getYear(t *testing.T, api httpx.API, query string, status int) yearReport {
	t.Helper()
	router := gin.New()
	api.RouterGroup = router.Group("/api/v1")
	Register(api)
	w := httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/v1/analytics/yearly"+query, nil))
	if w.Code != status || strings.Contains(w.Body.String(), "私密") {
		t.Fatalf("unexpected status/response %d %s", w.Code, w.Body)
	}
	var report yearReport
	if status == http.StatusOK {
		if err := json.Unmarshal(w.Body.Bytes(), &report); err != nil {
			t.Fatal(err)
		}
	}
	return report
}

const seedYear = `
insert into accounts(id,name,type) values(1,'私密账户','cash'),(2,'钱包','cash');
insert into categories(id,name,type) values(1,'餐饮','expense'),(2,'交通','expense'),(3,'工资','income'),(4,'奖金','income');
insert into transactions(id,type,amount_cents,account_id,to_account_id,category_id,occurred_on,refund_of_id,exclude_from_stats,created_at,updated_at,remark)
values
(1,'expense',1000,1,null,1,'2023-12-31',null,0,'','','私密商户'),
(2,'income',1500,1,null,3,'2023-01-01',null,0,'','',''),
(3,'income',501,1,null,null,'2024-01-01',1,0,'','',''),
(4,'income',1001,1,null,3,'2024-02-29',null,0,'','',''),
(5,'expense',2000,1,null,null,'2024-12-31',null,0,'','',''),
(6,'expense',15000,1,null,1,'2024-05-01',null,1,'','',''),
(7,'transfer',2500,1,2,null,'2024-05-01',null,0,'','',''),
(8,'income',400,1,null,null,'2024-06-01',1,1,'','',''),
(9,'income',4000,1,null,4,'2024-07-01',null,1,'','',''),
(10,'income',100,1,null,null,'2025-01-01',5,0,'','',''),
(11,'income',9999,1,null,3,'2022-12-31',null,0,'','','');
insert into transaction_splits(transaction_id,category_id,amount_cents)
values(1,1,600),(1,2,400),(4,3,801),(4,4,200);`

func TestYearReportAccounting(t *testing.T) {
	// Scope must win over the default database (a different, empty book).
	selected := yearDB(t, seedYear)
	api := httpx.API{DB: yearDB(t), Scope: func(c *httpx.C) error { c.DB = selected; return nil }}
	r := getYear(t, api, "?year=2024", 200)
	if r.Current != (yearTotals{"2024", Totals{Flow{1001, 1499}, 2}, -498, 1}) ||
		r.Previous != (yearTotals{"2023", Totals{Flow{1500, 1000}, 2}, 500, 0}) {
		t.Fatalf("current=%+v previous=%+v", r.Current, r.Previous)
	}
	if len(r.Months) != 12 || r.Months[0].ExpenseCents != -501 || r.Months[0].BalanceCents != 501 ||
		r.Months[0].TxCount != 0 || r.Months[0].RefundCount != 1 || r.Months[1].IncomeCents != 1001 ||
		r.Months[11].BalanceCents != -2000 {
		t.Fatalf("months=%+v", r.Months)
	}
	for i, m := range r.Months {
		if m.Label != fmt.Sprintf("2024-%02d", i+1) || (i >= 2 && i < 11 && (m.TxCount != 0 || m.RefundCount != 0 || m.Flow != (Flow{}))) {
			t.Fatalf("month %d: %+v", i+1, m)
		}
	}
	inc, exp := r.IncomeCategories, r.ExpenseCategories
	if inc.TotalCents != r.Current.IncomeCents || len(inc.Items) != 2 || inc.Items[0].Name != "工资" ||
		inc.Items[0].AmountCents != 801 || inc.Items[1].AmountCents != 200 {
		t.Fatalf("income split: %+v", inc)
	}
	if exp.TotalCents != r.Current.ExpenseCents || len(exp.Items) != 3 || exp.Items[0].CategoryID != nil ||
		exp.Items[0].AmountCents != 2000 || exp.Items[0].Percent != 100 ||
		exp.Items[1].Name != "交通" || exp.Items[1].AmountCents != -200 || exp.Items[1].TxCount != 0 ||
		exp.Items[2].Name != "餐饮" || exp.Items[2].AmountCents != -301 || exp.Items[2].Percent != 0 {
		t.Fatalf("cross-year refund: %+v", exp)
	}
	refunds := getYear(t, api, "?year=2025", 200)
	if refunds.Previous != r.Current || refunds.Current != (yearTotals{"2025", Totals{Flow{0, -100}, 0}, 100, 1}) {
		t.Fatalf("refund-only year=%+v", refunds)
	}
}

func TestYearReportEmptyAndValidation(t *testing.T) {
	api := httpx.API{DB: yearDB(t)}
	r := getYear(t, api, "", 200)
	if r.Current != (yearTotals{Year: time.Now().Format("2006")}) || r.IncomeCategories.Items == nil ||
		r.ExpenseCategories.Items == nil || len(r.Months) != 12 {
		t.Fatalf("empty report=%+v", r)
	}
	for _, query := range []string{"?year=", "?year=0000", "?year=24", "?year=2024-01", "?year=10000", "?year=2024&year=2025"} {
		getYear(t, api, query, 400)
	}
	for _, year := range []string{"0001", "9999"} {
		if r := getYear(t, api, "?year="+year, 200); r.Months[11].Label != year+"-12" {
			t.Fatalf("invalid month: %+v", r.Months[11])
		}
	}
	api.Check = func(*gin.Context, db.Query) error { return errs.Unauthorized("请登录") }
	getYear(t, api, "?year=2024", 401)
}

func TestYearReportOverflow(t *testing.T) {
	total := yearTotals{Totals: Totals{Flow: Flow{IncomeCents: math.MaxInt64}}}
	for _, flow := range []Flow{{IncomeCents: 1}, {ExpenseCents: -1}} {
		v := total
		if err := v.add(yearMonth{Point: Point{Flow: flow}}); err == nil {
			t.Fatal("overflow should not wrap", flow)
		}
	}
}
