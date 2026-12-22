package main

import (
	"testing"
	"time"
)

const planAPI = "/budgets/plans"
const rollPath = planAPI + "/rollover"
const goalsPath = planAPI + "/goals"
const subscriptionPath = planAPI + "/subscriptions"

func planRace(t *testing.T, f *fixture, op flowWrite, want int) {
	t.Helper()
	a, b := raceFlowWrites(f, op, op)
	if b.Code == want {
		a, b = b, a
	}
	if a.Code != want || b.Code != 409 {
		t.Fatalf("expected one winner: %d %s, %d %s", a.Code, a.Body, b.Code, b.Body)
	}
}

func TestPlansRolloverFlow(t *testing.T) {
	f := setup(t)
	f.account("cash", 100000)
	budget := func(month string, limit int) object {
		return f.request("PUT", "/budgets/monthly", object{"month": month, "limit_cents": limit}, 200, "")
	}
	source := budget("2024-02", 10000)
	category := f.request("PUT", "/budgets/categories", object{"month": "2024-02", "category_id": 1, "limit_cents": 2500}, 200, "")
	budget("2024-03", 300)
	preview := func() object { return f.get(rollPath + "?month=2024-02") }
	m := preview()
	ids := []any{source["id"], category["id"]}
	body := object{"month": "2024-02", "preview_token": m["preview_token"], "budget_ids": ids}
	f.request("POST", rollPath, body, 400, "")
	body["confirm"] = true
	expense := tx("expense", 3000, "2024-02-29")
	expense["category_id"] = 1
	original := f.create("/transactions", expense)
	f.request("POST", rollPath, body, 409, "")
	// The same overall spend with a changed allocation invalidates the preview.
	body["preview_token"] = preview()["preview_token"]
	f.request("PUT", "/transactions/1/splits", object{"base_updated_at": original["updated_at"], "refund_versions": object{},
		"items": []object{{"category_id": 1, "amount_cents": 2000}, {"category_id": 2, "amount_cents": 1000}}}, 200, "")
	f.request("POST", rollPath, body, 409, "")
	refund := tx("income", 300, "2024-02-29")
	refund["refund_of_id"] = original["id"]
	f.create("/transactions", refund)
	ignored := tx("expense", 99, "2024-02-29")
	ignored["exclude_from_stats"] = true
	f.create("/transactions", ignored)
	body["preview_token"] = preview()["preview_token"]
	dest := budget("2024-03", 501)
	f.request("POST", rollPath, body, 409, "")
	m = preview()
	eq(t, m["next_month"], "2024-03")
	eq(t, rows(m)[0].(object)["amount_cents"], 7300)
	eq(t, rows(m)[0].(object)["after_cents"], 7801)
	eq(t, rows(m)[1].(object)["amount_cents"], 700)
	body["preview_token"] = m["preview_token"]
	body["budget_ids"] = []any{source["id"], source["id"]}
	f.request("POST", rollPath, body, 409, "")
	eq(t, preview(), m)
	body["budget_ids"] = ids
	planRace(t, f, flowWrite{"POST", rollPath, body}, 200)
	f.request("POST", rollPath, body, 409, "")
	got := f.get("/budgets?month=2024-03")
	eq(t, got["monthly"].(object)["limit_cents"], 7801)
	eq(t, got["categories"].([]any)[0].(object)["limit_cents"], 700)
	eq(t, rows(preview())[0].(object)["applied_cents"], 7300)
	f.request("DELETE", "/budgets/"+JSON(dest["id"]), nil, 200, "")
	body["preview_token"] = preview()["preview_token"]
	f.request("POST", rollPath, body, 409, "")
	eq(t, rows(preview())[0].(object)["amount_cents"], 0)
	f.request("GET", rollPath+"?month=2023-13", nil, 400, "")
	f.request("GET", rollPath+"?month="+time.Now().Format("2006-01"), nil, 400, "")
	budget("2023-12", 1000)
	eq(t, f.get(rollPath + "?month=2023-12")["next_month"], "2024-01")
}

func TestPlansSavingsFlow(t *testing.T) {
	f := setup(t)
	f.account("bank", 5600)
	goal := object{"client_key": "trip", "name": "旅行", "target_cents": 10000, "due_on": "2028-02-29"}
	created := f.create(goalsPath, goal)
	f.request("POST", goalsPath, goal, 409, "")
	eq(t, created["saved_cents"], 0)
	path := goalsPath + "/" + JSON(created["id"])
	part := object{"version": 1, "client_key": "first", "amount_cents": 2000, "occurred_on": "2024-01-31"}
	planRace(t, f, flowWrite{"POST", path + "/entries", part}, 201)
	part["version"] = 2
	f.request("POST", path+"/entries", part, 409, "")
	f.request("PUT", path, object{"version": 2, "target_cents": 1999, "name": "旅行"}, 400, "")
	part["amount_cents"], part["client_key"] = 8001, "second"
	f.request("POST", path+"/entries", part, 400, "")
	part["amount_cents"] = 8000
	goal = f.create(path+"/entries", part)
	eq(t, goal["saved_cents"], 10000)
	eq(t, goal["completed"], true)
	eq(t, goal["version"], 3)
	entry := goal["entries"].([]any)[0].(object)
	undo := object{"version": 3, "entry_id": entry["id"]}
	planRace(t, f, flowWrite{"POST", path + "/revoke", undo}, 200)
	undo["version"] = 4
	f.request("POST", path+"/revoke", undo, 409, "")
	got := rows(f.get(goalsPath))[0].(object)
	eq(t, got["completed"], false)
	eq(t, got["saved_cents"], 2000)
	eq(t, got["entries"].([]any)[0].(object)["revoked"], true)
	got = f.request("PUT", path, object{"version": 4, "target_cents": 12000, "name": "出行"}, 200, "")
	eq(t, got["name"], "出行")
	eq(t, f.get("/transactions")["total"], 0)
	eq(t, rows(f.get("/accounts"))[0].(object)["balance_cents"], 5600)
}

func testPlanSubscription() object {
	return object{"client_key": "sub", "name": "云盘", "amount_cents": 1000, "frequency": "monthly", "anchor_on": time.Now().Format(time.DateOnly), "reminder_days": 0, "status": "active"}
}

func TestPlansSubscriptionFlow(t *testing.T) {
	f := setup(t)
	f.account("cash", 5600)
	now := time.Now()
	first := now.AddDate(0, 0, 1-now.Day())
	for _, d := range []time.Time{first.AddDate(0, -2, -1), first.AddDate(0, -1, -1)} {
		b := tx("expense", 1000, d.Format(time.DateOnly))
		b["remark"] = "云盘"
		f.create("/transactions", b)
	}
	suggestions := func() []any { return rows(f.get(planAPI + "/candidates")) }
	matches := suggestions()
	eq(t, len(matches), 1)
	eq(t, matches[0].(object)["frequency"], "monthly")
	body := testPlanSubscription()
	rule := tx("expense", 1000, now.AddDate(0, 0, 5).Format(time.DateOnly))
	rule["name"], rule["auto_enabled"], rule["frequency"] = "云盘", false, "monthly"
	f.create("/recurring", rule)
	eq(t, len(suggestions()), 0)
	created := f.create(subscriptionPath, body)
	eq(t, created["has_recurring"], false)
	f.request("PUT", "/recurring/1", object{"auto_enabled": true}, 200, "")
	eq(t, rows(f.get(subscriptionPath))[0].(object)["has_recurring"], true)
	eq(t, created["remind"], true)
	eq(t, created["next_on"], body["anchor_on"])
	f.request("POST", subscriptionPath, body, 409, "")
	body["client_key"] = "another"
	f.request("POST", subscriptionPath, body, 409, "")
	delete(body, "client_key")
	path := subscriptionPath + "/" + JSON(created["id"])
	body["version"], body["status"] = 1, "paused"
	planRace(t, f, flowWrite{"PUT", path, body}, 200)
	paused := rows(f.get(subscriptionPath))[0].(object)
	eq(t, paused["next_on"], "")
	eq(t, paused["remind"], false)
	body["version"], body["status"], body["amount_cents"] = 2, "active", 1200
	body["anchor_on"] = "2023-02-29"
	f.request("PUT", path, body, 400, "")
	body["anchor_on"] = "2024-02-29"
	eq(t, f.request("PUT", path, body, 200, "")["amount_cents"], 1200)
	body["version"], body["status"] = 3, "cancelled"
	eq(t, f.request("PUT", path, body, 200, "")["remind"], false)
	body["version"], body["status"] = 4, "active"
	f.request("PUT", path, body, 409, "")
	eq(t, f.get("/transactions")["total"], 2)
	eq(t, rows(f.get("/accounts"))[0].(object)["balance_cents"], 3600)
	eq(t, rows(f.get("/recurring"))[0].(object)["auto_enabled"], true)
}

func TestPlansBackupRoundTrip(t *testing.T) {
	f := setup(t)
	f.request("PUT", "/budgets/monthly", object{"month": "2024-01", "limit_cents": 99}, 200, "")
	p := f.get(rollPath + "?month=2024-01")
	f.request("POST", rollPath, object{"month": "2024-01", "preview_token": p["preview_token"], "budget_ids": []any{rows(p)[0].(object)["budget_id"]}, "confirm": true}, 200, "")
	f.create(goalsPath, object{"client_key": "emergency", "name": "应急金", "target_cents": 100})
	f.create(goalsPath+"/1/entries", object{"client_key": "one", "version": 1, "amount_cents": 70, "occurred_on": "2024-02-29"})
	f.create(subscriptionPath, testPlanSubscription())
	snap := f.get("/backup/export")
	f.request("POST", "/backup/clear-data", object{}, 200, "")
	eq(t, len(rows(f.get(goalsPath))), 0)
	f.request("POST", "/backup/restore", snap, 200, "")
	eq(t, f.get("/backup/export")["data"], snap["data"])
	eq(t, rows(f.get(rollPath + "?month=2024-01"))[0].(object)["amount_cents"], 0)
	for table, patches := range map[string][]object{
		"savings_goals":    {{"version": 1}, {"due_on": "2023-02-29"}, {"name": " "}},
		"savings_entries":  {{"amount_cents": 101}, {"note": "\n"}, {"client_key": "*"}},
		"subscriptions":    {{"name_key": "other"}, {"anchor_on": ""}, {"frequency": "daily"}},
		"budget_rollovers": {{"source_month": "2024-13"}, {"amount_cents": 77}},
	} {
		for _, patch := range patches {
			bad := Decode(JSON(snap))
			row := bad["data"].(object)[table].([]any)[0].(object)
			for k, v := range patch {
				row[k] = v
			}
			f.request("POST", "/backup/restore", bad, 400, "")
			eq(t, f.get("/backup/export")["data"], snap["data"])
		}
	}
	f.create(goalsPath+"/1/entries", object{"client_key": "two", "version": 2, "amount_cents": 30, "occurred_on": "2024-03-01"})
}

func TestPlansSubscriptionAlreadyChargedToday(t *testing.T) {
	f := setup(t)
	f.account("cash", 10000)
	f.account("bank", 0)
	today := f.get(subscriptionPath)["today"].(string)
	post := func(day string, cents int64, remark string) object {
		b := tx("expense", cents, day)
		b["remark"] = remark
		return f.create("/transactions", b)
	}
	at, _ := time.Parse(time.DateOnly, today)
	post(at.AddDate(0, 0, -7).Format(time.DateOnly), 1000, "Cloud")
	post(today, 1000, " Cloud ")
	suggestion := rows(f.get(planAPI + "/candidates"))[0].(object)
	sub := testPlanSubscription()
	sub["name"], sub["anchor_on"], sub["frequency"] = "CLOUD", suggestion["anchor_on"], suggestion["frequency"]
	created := f.create(subscriptionPath, sub)
	eq(t, created["next_on"], suggestion["next_on"])
	eq(t, created["remind"], false)
	query := func() object { return rows(f.get(subscriptionPath))[0].(object) }
	partial := tx("income", 20, today)
	partial["account_id"], partial["refund_of_id"] = 2, 2
	f.create("/transactions", partial)
	eq(t, query(), created)
	f.request("DELETE", "/transactions/3", nil, 200, "")
	f.request("DELETE", "/transactions/2", nil, 200, "")
	post(today, 999, "cloud")
	post(today, 1000, "Another")
	eq(t, query()["next_on"], today)
	eq(t, query()["remind"], true)
}
