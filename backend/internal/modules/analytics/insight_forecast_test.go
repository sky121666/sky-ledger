package analytics

import (
	"testing"
	"time"
)

func TestInsightForecastSchedulesPostedAndUncertainty(t *testing.T) {
	f := insightsAt(t, "2024-02-26")
	f.sql("update accounts set balance_cents=102000 where id=1")
	f.sql("update accounts set balance_cents=8888 where id=3")
	f.post(1, "2023-12-01", "晚餐", 3100, 1)
	f.post(2, "2024-01-03", "午餐", 6200, 1)
	f.post(3, "2024-01-15", "房租", 50000, 1)
	f.post(4, "2024-02-28", "月刊", 1000, 1)
	f.sql(`insert into account_logs(account_id,transaction_id,type,delta_cents,occurred_on,created_at) values
	(1,4,'expense',-1000,'2024-02-28',''),(1,null,'income',3000,'2024-03-01','')`)
	for _, body := range []string{
		`{"name":"工资","amount_cents":600000,"type":"income","account_id":1,"next_run_on":"2024-02-27","frequency":"monthly"}`,
		`{"name":"房租","amount_cents":50000,"type":"expense","account_id":1,"next_run_on":"2024-01-31","anchor_day":31,"frequency":"monthly"}`,
		`{"name":"阅读","remark":"月刊","amount_cents":1000,"type":"expense","account_id":1,"next_run_on":"2024-02-28","frequency":"monthly"}`,
		`{"name":"暂停","amount_cents":10,"type":"expense","account_id":1,"next_run_on":"2024-02-26","frequency":"daily","auto_enabled":false}`,
		`{"name":"内部划转","amount_cents":100,"type":"transfer","account_id":1,"to_account_id":2,"next_run_on":"2024-02-26","frequency":"daily"}`,
	} {
		f.sql("insert into recurring(body) values(?)", body)
	}
	f.subscription("月刊", "monthly", "2024-01-28", 1000)
	f.subscription("房租", "monthly", "2024-01-31", 50000)
	f.subscription("网盘", "monthly", "2024-01-31", 500)
	f.subscription("周刊", "weekly", "2024-01-29", 100)
	f.subscription("年费", "yearly", "2020-02-29", 1200)
	f.subscription("停订", "monthly", "2024-02-28", 9)
	f.sql("update subscriptions set status='paused' where name='停订'")
	f.sql(`insert into plans(name,total_cents,remaining_cents,installment_cents,total_periods,paid_periods,due_day,next_due_date) values
	('分期',30001,10001,10000,3,2,31,'2024-02-29'),('逾期',9000,8000,3000,3,0,1,'2024-01-01')`)
	var out cashForecast
	f.request("analytics/cash-flow", "", 200, &out)
	want := int64(600000 - 50000 - 1000 - 500 - 100 - 1200 - 10001 - 2000)
	if out.OpeningCents != 100000 || out.EndOn != "2024-02-29" || out.ScheduledCents != want || out.MergedCount != 2 || out.PostedCount != 1 || len(out.Items) != 8 || out.Items[0].Name != "逾期" {
		t.Fatal(out)
	}
	if out.HistoryMonths != 2 || out.DaysLeft != 3 || out.VariableCents != 450 || out.ProjectedCents != 100000+want-450 || out.LowCents != 100000+want-600 || out.HighCents != 100000+want-300 {
		t.Fatal(out)
	}
	// Repeated reads must not write, advance or mutate any rule.
	var again cashForecast
	f.request("analytics/cash-flow", "", 200, &again)
	if again.ProjectedCents != out.ProjectedCents || len(again.Items) != len(out.Items) {
		t.Fatal(again)
	}
}

func TestInsightAnchorRestoration(t *testing.T) {
	for _, tc := range []struct {
		freq, first, date string
		day               int
		want              bool
	}{
		{"monthly", "2024-01-31", "2024-02-29", 0, true},
		{"monthly", "2024-01-31", "2024-03-29", 0, false},
		{"monthly", "2024-02-29", "2024-03-31", 31, true},
		{"monthly", "2023-01-31", "2023-02-28", 31, true},
		{"yearly", "2020-02-29", "2023-02-28", 0, true},
		{"yearly", "2020-02-29", "2024-02-29", 0, true},
		{"weekly", "2024-02-02", "2024-01-26", 0, false},
		{"daily", "2020-01-01", "2024-01-01", 0, true},
	} {
		d, _ := time.Parse(time.DateOnly, tc.date)
		r := insightRule{Next: tc.first, Day: tc.day, Frequency: tc.freq}
		if r.dueOn(d) != tc.want {
			t.Error(tc)
		}
	}
}

func TestInsightForecastNoSamples(t *testing.T) {
	f := insightsAt(t, "2025-01-31")
	var out cashForecast
	f.request("analytics/cash-flow", "", 200, &out)
	if out.HistoryMonths != 0 || out.ProjectedCents != 0 || out.DaysLeft != 0 || out.Items == nil {
		t.Fatal(out)
	}
}

func TestInsightEstimateIgnoresRefundOnlyMonths(t *testing.T) {
	f := insightsAt(t, "2024-03-20")
	f.post(1, "2023-11-25", "设备", 2500, 1)
	f.sql("insert into transactions(occurred_on,type,amount_cents,account_id,refund_of_id,created_at,updated_at) values('2024-01-03','income',1000,1,1,'','')")
	f.post(3, "2024-02-10", "日常", 2900, 1)
	var out cashForecast
	f.request("analytics/cash-flow", "", 200, &out)
	if out.HistoryMonths != 1 || out.VariableCents != 1100 || out.ProjectedCents != -1100 || out.HighCents != out.LowCents {
		t.Fatal(out)
	}
}
