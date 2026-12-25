package main

import (
	"testing"
	"time"
)

func TestRecurringResumeSelectedDayOnce(t *testing.T) {
	allowParallel(t)
	f := setup(t)
	f.account("bank", 50000)
	now := time.Now()
	day := func(offset int) string { return now.AddDate(0, 0, offset).Format(time.DateOnly) }
	rule := tx("expense", 1850, day(-2))
	rule["name"], rule["frequency"], rule["next_run_on"], rule["auto_enabled"] = "早餐", "daily", day(-2), false
	f.create("/recurring", rule)
	f.create("/transactions", tx("expense", 1850, day(-2)))

	preview := f.get("/recurring/1/resume-preview")
	eq(t, preview["total"], 3)
	eq(t, preview["next_run_on"], day(1))
	for i, row := range rows(preview) {
		eq(t, row, object{"occurred_on": day(i - 2), "amount_cents": 1850, "possible_duplicate": i == 0})
	}
	eq(t, f.get("/transactions")["total"], 1)

	choice := object{"preview_token": preview["preview_token"], "dates": []string{day(-1)}}
	result := f.request("POST", "/recurring/1/resume", choice, 200, "")
	eq(t, result["executed"], 1)
	eq(t, result["next_run_on"], day(1))
	f.request("POST", "/recurring/1/resume", choice, 409, "")
	eq(t, f.request("POST", "/recurring/run-due", object{}, 200, "")["executed"], 0)

	entries := f.get("/transactions")
	eq(t, entries["total"], 2)
	eq(t, rows(entries)[0].(object)["occurred_on"], day(-1))
	eq(t, rows(entries)[1].(object)["occurred_on"], day(-2))
	eq(t, rows(f.get("/accounts"))[0].(object)["balance_cents"], 46300)
	saved := rows(f.get("/recurring"))[0].(object)
	eq(t, saved["auto_enabled"], true)
	eq(t, saved["last_run_on"], day(-1))
	eq(t, saved["next_run_on"], day(1))
}
