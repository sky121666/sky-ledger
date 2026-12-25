package main

import (
	"context"
	"io"
	"net"
	"net/http"
	"strings"
	"testing"
	"time"

	"sky-ledger/internal/modules/ai"
)

const auditRules = "/transactions/duplicate-ignore-rules"

func TestAuditPolishRecurring(t *testing.T) {
	f := setup(t)
	f.account("cash", 0)
	today := time.Now().Format(time.DateOnly)
	b := tx("expense", 1200, today)
	f.create("/transactions", b)
	b["name"], b["frequency"], b["next_run_on"], b["auto_enabled"] = "房租", "monthly", today, true
	f.create("/recurring", b)
	f.create("/recurring", b)
	eq(t, f.request("POST", "/recurring/run-due", object{}, 200, "")["executed"], 2)
	for range 2 {
		eq(t, f.request("POST", "/recurring/1/execute", object{}, 200, "")["suspect_of_id"], nil)
	}
	eq(t, f.get("/transactions")["total"], 5)
	eq(t, len(rows(f.get("/transactions/duplicates"))), 0)
}

func ignoreAuditRule(f *fixture, dup object) object {
	f.t.Helper()
	res := f.request("POST", "/transactions/"+JSON(dup["id"])+"/resolve-duplicate", object{"action": "ignore_rule"}, 200, "")
	eq(f.t, res["transaction"].(object)["suspect_of_id"], nil)
	return res["rule"].(object)
}

func TestAuditPolishRules(t *testing.T) {
	f := setup(t)
	f.account("cash", 0)
	f.account("bank", 0)
	create := func(account int, amount int64, remark string) object {
		b := tx("expense", amount, "2026-12-01")
		b["account_id"], b["remark"] = account, remark
		return f.create("/transactions", b)
	}
	checkDuplicate := func(account int, amount int64, remark string) object {
		t.Helper()
		create(account, amount, remark)
		dup := create(account, amount, remark)
		if dup["suspect_of_id"] == nil {
			t.Fatalf("missing duplicate %v", dup)
		}
		return dup
	}
	dup := checkDuplicate(1, 100, "Café")
	checkDuplicate(2, 100, " CAFÉ ")
	other := checkDuplicate(1, 100, "地铁")
	rule := ignoreAuditRule(f, dup)
	eq(t, ignoreAuditRule(f, dup)["id"], rule["id"])
	eq(t, rule["remark"], "café")
	eq(t, rule["account_id"], 0)
	eq(t, rule["account_name"], "")
	pending := rows(f.get("/transactions/duplicates"))
	eq(t, len(pending), 1)
	eq(t, pending[0].(object)["transaction"].(object)["id"], other["id"])
	eq(t, create(2, 100, "Café")["suspect_of_id"], nil)
	checkDuplicate(1, 101, "Café")
	empty := checkDuplicate(1, 200, "")
	checkDuplicate(2, 200, "")
	blankRule := ignoreAuditRule(f, empty)
	eq(t, blankRule["account_name"], "cash")
	eq(t, blankRule["account_id"], 1)
	eq(t, create(1, 200, "")["suspect_of_id"], nil)
	checkDuplicate(2, 200, "")
	eq(t, len(rows(f.get(auditRules))), 2)
	f.request("DELETE", auditRules+"/"+JSON(rule["id"]), nil, 200, "")
	eq(t, len(rows(f.get(auditRules))), 1)
	checkDuplicate(1, 100, "Café")
}

func TestAuditPolishBackup(t *testing.T) {
	f := setup(t)
	f.account("cash", 0)
	b := tx("expense", 1500, "2026-12-01")
	b["remark"] = "Lunch"
	f.create("/transactions", b)
	dup := f.create("/transactions", b)
	pending := f.get("/backup/export")
	rule := ignoreAuditRule(f, dup)
	backup := f.get("/backup/export")
	const key = "duplicate_ignore_rules"
	saved := backup[key].([]any)[0].(object)
	eq(t, saved["id"], rule["id"])
	f.request("DELETE", auditRules+"/"+JSON(rule["id"]), nil, 200, "")
	saved["remark"] = " LUNCH "
	f.request("POST", "/backup/restore", backup, 200, "")
	eq(t, rows(f.get(auditRules)), []object{rule})
	// An imported pending transaction can already have a matching rule.
	pending[key] = backup[key]
	f.request("POST", "/backup/restore", pending, 200, "")
	eq(t, ignoreAuditRule(f, dup), rule)
	eq(t, len(rows(f.get(auditRules))), 1)
	for k, v := range (object{"amount_cents": -1, "account_id": 999, "created_at": "bad", "id": 0, "type": "bad"}) {
		orig := saved[k]
		saved[k] = v
		f.request("POST", "/backup/restore", backup, 400, "")
		saved[k] = orig
		eq(t, rows(f.get(auditRules)), []object{rule})
	}
	// Reject invalid remark/account_id scope combinations.
	for _, invalid := range []object{
		{"id": 99, "type": "expense", "account_id": 0, "amount_cents": 100, "remark": "", "created_at": saved["created_at"]},
		{"id": 99, "type": "expense", "account_id": 1, "amount_cents": 100, "remark": "lunch", "created_at": saved["created_at"]},
	} {
		backup[key] = []object{invalid}
		f.request("POST", "/backup/restore", backup, 400, "")
	}
	backup[key] = []object{saved}
	// Empty-remark rule attached to a logless account must be deleted with that account.
	orphan := f.get("/backup/export")
	orphan["data"].(object)["accounts"] = append(orphan["data"].(object)["accounts"].([]any), object{
		"id": 9, "name": "empty", "type": "cash", "icon": "wallet", "initial_balance_cents": 0, "balance_cents": 0, "credit_limit_cents": 0, "note": "", "is_archived": false, "sort_order": 0,
	})
	orphan[key] = []object{{"id": 2, "type": "expense", "account_id": 9, "amount_cents": 500, "remark": "", "created_at": saved["created_at"]}}
	f.request("POST", "/backup/restore", orphan, 200, "")
	f.request("DELETE", "/accounts/9", nil, 200, "")
	eq(t, len(rows(f.get(auditRules))), 0)
	reexported := f.get("/backup/export")
	f.request("POST", "/backup/restore", reexported, 200, "")

	duplicate := Decode(JSON(saved))
	duplicate["id"], duplicate["remark"] = 999, "lunch"
	backup[key] = []object{saved, duplicate}
	f.request("POST", "/backup/restore", backup, 400, "")
	delete(backup, key)
	f.request("POST", "/backup/restore", backup, 200, "")
	eq(t, len(rows(f.get(auditRules))), 0)
	eq(t, f.get("/transactions")["total"], 2)
}

func TestAuditPolishNotificationLogs(t *testing.T) {
	restoreDNS := ai.SetLookupIPAddrForTest(func(context.Context, string) ([]net.IPAddr, error) {
		return []net.IPAddr{{IP: net.ParseIP("93.184.216.34")}}, nil
	})
	defer restoreDNS()
	f := setup(t)
	old := http.DefaultTransport
	defer func() { http.DefaultTransport = old }()
	code := 200
	http.DefaultTransport = transport(func(*http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: code, Body: io.NopCloser(strings.NewReader(`{"errcode":0}`))}, nil
	})
	ch := f.create("/notifications/channels", object{"type": "wecom", "name": "企微", "config": object{"mode": "webhook", "webhook_url": "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=k1"}})
	for i := range 120 {
		if i == 119 {
			code = 500
		}
		eq(t, f.request("POST", "/notifications/channels/"+JSON(ch["id"])+"/test", nil, 200, "")["ok"], code == 200)
	}
	const logs = "/notifications/logs"
	eq(t, len(rows(f.get(logs))), 50)
	all := rows(f.get(logs + "?limit=200"))
	eq(t, len(all), 120)
	eq(t, all[119].(object)["id"], 1)
	eq(t, len(rows(f.get(logs+"?limit=200&status=sent"))), 119)
	eq(t, len(rows(f.get(logs+"?status=failed"))), 1)
	latest := rows(f.get(logs + "?limit=1"))
	eq(t, len(latest), 1)
	eq(t, latest[0].(object)["status"], "failed")
	for _, query := range []string{"limit=0", "limit=-1", "limit=201", "limit=1.5", "limit=%2B1", "limit=abc", "status=unknown"} {
		f.request("GET", logs+"?"+query, nil, 400, "")
	}
}
