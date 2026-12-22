package liabilities

import (
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/httpx"

	"github.com/gin-gonic/gin"
)

type planFixture struct {
	t      *testing.T
	d      *db.DB
	router *gin.Engine
}

func newPlanFixture(t *testing.T) planFixture {
	t.Helper()
	d, err := db.Open(t.TempDir() + "/test.db")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { d.Close() })
	if _, err = d.RW.Exec("insert into accounts(name,type,balance_cents) values('银行','bank',50000),('负债','loan',30000)"); err != nil {
		t.Fatal(err)
	}
	router := gin.New()
	Register(httpx.API{RouterGroup: router.Group("/"), DB: d})
	return planFixture{t, d, router}
}

func (f planFixture) request(method, path, body string, status int, dest any) {
	f.t.Helper()
	w := httptest.NewRecorder()
	f.router.ServeHTTP(w, httptest.NewRequest(method, "/liabilities/plans"+path, strings.NewReader(body)))
	if w.Code != status {
		f.t.Fatalf("%s %s: got %d want %d %s", method, path, w.Code, status, w.Body.String())
	}
	if dest != nil {
		if err := json.Unmarshal(w.Body.Bytes(), dest); err != nil {
			f.t.Fatal(err)
		}
	}
}

func (f planFixture) payment(cents, status int) Plan {
	f.t.Helper()
	var p Plan
	f.request("POST", "/1/pay", fmt.Sprintf(`{"amount_cents":%d,"from_account_id":1,"occurred_on":"2026-12-22","remark":"部分"}`, cents), status, &p)
	return p
}

func (f planFixture) checkDue(count, due, remaining int64) {
	f.t.Helper()
	c := &httpx.C{Q: f.d.RO, Now: time.Date(2026, 12, 22, 12, 0, 0, 0, time.Local)}
	got, err := Upcoming(c)
	if err != nil || got.UpcomingBillsCount != count || got.UpcomingBillsCents != due {
		f.t.Fatalf("upcoming %+v %v, want %d plans, %d cents", got, err, count, due)
	}
	result, err := overview(c)
	if err != nil {
		f.t.Fatal(err)
	}
	m := result.(Overview)
	if m.MonthlyDueCents != due || m.TotalRemainingDebtCents != remaining {
		f.t.Fatalf("overview %+v, want %d due, %d left", m, due, remaining)
	}
}

func TestPartialInstallment(t *testing.T) {
	f := newPlanFixture(t)
	f.request("POST", "", `{"name":"模拟","account_id":2,"total_cents":30000,"installment_cents":10000,"total_periods":3,"next_due_date":"2026-12-25"}`, 201, nil)
	p := f.payment(2000, 200)
	if p.PaidPeriods != 0 || p.NextDueDate != "2026-12-25" || p.RemainingCents != 28000 {
		t.Fatalf("first partial: %+v", p)
	}
	f.checkDue(1, 8000, 28000)
	f.payment(28001, 400)
	f.payment(0, 400)
	f.payment(-1, 400)
	f.checkDue(1, 8000, 28000)
	p = f.payment(8000, 200)
	if p.PaidPeriods != 1 || p.NextDueDate != "2027-01-25" || p.RemainingCents != 20000 {
		t.Fatalf("first complete: %+v", p)
	}
	f.checkDue(0, 0, 20000)
	p = f.payment(15000, 200)
	if p.PaidPeriods != 2 || p.NextDueDate != "2027-02-25" || p.RemainingCents != 5000 {
		t.Fatalf("second plus partial: %+v", p)
	}
	p = f.payment(5000, 200)
	if p.Status != "paid" || p.PaidPeriods != 3 || p.RemainingCents != 0 {
		t.Fatalf("settled: %+v", p)
	}
	f.payment(1, 400)
	f.checkDue(0, 0, 0)
	var bank, debt, logs int
	if err := f.d.RO.QueryRow("select (select balance_cents from accounts where id=1),(select balance_cents from accounts where id=2),count(*) from account_logs").Scan(&bank, &debt, &logs); err != nil || bank != 20000 || debt != 0 || logs != 8 {
		t.Fatalf("balances and logs: %d %d %d %v", bank, debt, logs, err)
	}
}

func TestInstallmentLinkedAccountFailureRollsBack(t *testing.T) {
	f := newPlanFixture(t)
	f.request("POST", "", `{"name":"贷款","account_id":2,"total_cents":40000,"installment_cents":10000,"total_periods":4,"next_due_date":"2026-12-25"}`, 201, nil)
	// The plan allows this payment, but it exceeds the loan account's balance.
	f.payment(30001, 400)
	f.checkDue(1, 10000, 40000)
	var bank, logs int
	err := f.d.RO.QueryRow("select balance_cents,(select count(*) from account_logs) from accounts where id=1").Scan(&bank, &logs)
	if err != nil || bank != 50000 || logs != 0 {
		t.Fatalf("bank=%d logs=%d err=%v", bank, logs, err)
	}
}

func TestLegacyInstallmentReadAndPayment(t *testing.T) {
	f := newPlanFixture(t)
	_, err := f.d.RW.Exec(`insert into plans(name,total_cents,remaining_cents,installment_cents,total_periods,paid_periods,due_day,next_due_date) values
	('原先按笔计期',30000,28000,10000,3,1,25,'2027-01-25'),
	('尾款',15000,5000,10000,2,1,24,'2026-12-24')`)
	if err != nil {
		t.Fatal(err)
	}
	f.checkDue(2, 13000, 33000)
	var list struct{ Items []Plan }
	f.request("GET", "", "", 200, &list)
	if len(list.Items) != 2 || list.Items[1].PaidPeriods != 0 || list.Items[1].NextDueDate != "2026-12-25" {
		t.Fatalf("legacy list: %+v", list)
	}
	p := f.payment(8000, 200)
	if p.PaidPeriods != 1 || p.NextDueDate != "2027-01-25" {
		t.Fatalf("legacy repayment: %+v", p)
	}
	f.checkDue(1, 5000, 25000)
}

func TestInstallmentCrossesMultipleMonths(t *testing.T) {
	f := newPlanFixture(t)
	f.request("POST", "", `{"name":"月末","total_cents":40000,"installment_cents":10000,"next_due_date":"2024-01-31"}`, 201, nil)
	p := f.payment(25000, 200)
	if p.TotalPeriods != 4 || p.PaidPeriods != 2 || p.NextDueDate != "2024-03-31" {
		t.Fatalf("cross-period: %+v", p)
	}
	p = f.payment(5000, 200)
	if p.PaidPeriods != 3 || p.NextDueDate != "2024-04-30" {
		t.Fatalf("complete third: %+v", p)
	}
}

func TestInstallmentEditPreservesPrincipalPaidAndExplicitDate(t *testing.T) {
	f := newPlanFixture(t)
	var p Plan
	f.request("POST", "", `{"name":"已还一部分","total_cents":30000,"remaining_cents":18000,"installment_cents":10000,"total_periods":3,"next_due_date":"2026-12-25"}`, 201, &p)
	if p.PaidPeriods != 1 || p.NextDueDate != "2026-12-25" {
		t.Fatalf("initial balance: %+v", p)
	}
	f.checkDue(1, 8000, 18000)
	f.request("PUT", "/1", `{"total_cents":35000,"total_periods":4,"next_due_date":"2026-12-26"}`, 200, &p)
	if p.RemainingCents != 23000 || p.PaidPeriods != 1 || p.NextDueDate != "2026-12-26" {
		t.Fatalf("edited: %+v", p)
	}
	f.checkDue(1, 8000, 23000)
}
