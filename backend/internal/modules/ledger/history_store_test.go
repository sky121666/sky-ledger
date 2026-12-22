package ledger

import (
	"strings"
	"testing"
	"time"
)

func historyDraft() ruleJSON {
	return ruleJSON{"amount_cents": 850, "account_id": 1, "type": "expense", "occurred_on": "2026-12-01", "remark": "早餐"}
}

func TestHistoryExpiryAndCleanup(t *testing.T) {
	f := newRecurringFixture(t)
	f.call("POST", "/transactions", historyDraft(), 201)
	f.call("DELETE", "/transactions/1", nil, 200)
	old := time.Now().UTC().Add(-historyRetention - time.Hour)
	if _, err := f.d.RW.Exec("update transaction_history set recorded_at=?,expires_at=? where action='delete'", old.Format(time.RFC3339), old.Add(historyRetention).Format(time.RFC3339)); err != nil {
		t.Fatal(err)
	}
	if err := ValidateHistory(f.d.RO); err != nil {
		t.Fatal(err)
	}
	if n := f.call("GET", "/transactions/trash", nil, 200)["total"]; n != float64(0) {
		t.Fatal(n)
	}
	f.call("POST", "/transactions/1/restore", ruleJSON{"confirm": "restore", "version_id": 2, "base_updated_at": "before", "preview_token": "old"}, 409)
	f.checkLedger(0, 50000)
	f.call("POST", "/transactions", historyDraft(), 201)
	var n int
	if err := f.d.RO.QueryRow("select count(*) from transaction_history where transaction_id=1").Scan(&n); err != nil || n != 0 {
		t.Fatal(n, err)
	}
}

func TestHistorySnapshotChecksAndVersionReuse(t *testing.T) {
	f := newRecurringFixture(t)
	f.call("POST", "/transactions", historyDraft(), 201)
	draft := historyDraft()
	draft["amount_cents"] = 930
	current := f.call("PUT", "/transactions/1", draft, 200)
	data := f.call("GET", "/transactions/1/history", nil, 200)
	event := data["items"].([]any)[0].(map[string]any)
	req := ruleJSON{"confirm": "rollback", "version_id": event["id"], "base_updated_at": current["updated_at"], "preview_token": event["preview_token"]}
	if e := ValidateHistory(f.d.RO); e != nil {
		t.Fatal(e)
	}
	var before string
	if e := f.d.RO.QueryRow("select before_json from transaction_history where id=2").Scan(&before); e != nil {
		t.Fatal(e)
	}
	for _, mutation := range []string{
		"null", strings.Replace(before, "850", "-50", 1), strings.Replace(before, `"id":1`, `"id":2`, 1),
		strings.Replace(before, `"type":"expense"`, `"type":"expense","force_duplicate":true`, 1),
	} {
		if _, e := f.d.RW.Exec("update transaction_history set before_json=? where id=2", mutation); e != nil {
			t.Fatal(e)
		}
		if e := ValidateHistory(f.d.RO); e == nil {
			t.Fatalf("accepted malformed history %s", mutation)
		}
		f.call("POST", "/transactions/1/rollback", req, 400)
	}
	// The same ids, versions and timestamps can belong to a replacement archive.
	replaced := strings.Replace(before, "早餐", "午餐", 1)
	if _, e := f.d.RW.Exec("update transaction_history set before_json=? where id=2", replaced); e != nil {
		t.Fatal(e)
	}
	if _, e := f.d.RW.Exec("update transaction_history set after_json=? where id=1", replaced); e != nil {
		t.Fatal(e)
	}
	if e := ValidateHistory(f.d.RO); e != nil {
		t.Fatal(e)
	}
	f.call("POST", "/transactions/1/rollback", req, 409)
	f.checkLedger(1, 49070)
}

func TestHistoryBookSpecificUndoTokens(t *testing.T) {
	b := importBatch{ID: 5, Source: "sky", CreatedAt: "2026-12-01T10:00:00Z"}
	main := b.undoToken("main", nil, nil)
	if main != b.undoToken("", nil, nil) || main == b.undoToken("second", nil, nil) || b.undoToken("second", nil, nil) == b.undoToken("third", nil, nil) {
		t.Fatal("undo preview did not distinguish books")
	}
}
