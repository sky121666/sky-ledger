package widgets

import (
	"context"
	"encoding/json"
	"testing"
	"time"

	"sky-ledger/internal/platform/db"
)

func TestBuildSnapshot(t *testing.T) {
	d, err := db.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer d.Close()

	now := time.Date(2026, 4, 15, 10, 30, 0, 0, time.UTC)
	snap, err := BuildSnapshot(context.Background(), d, now)
	if err != nil {
		t.Fatalf("BuildSnapshot failed: %v", err)
	}
	if snap.Month != "2026-04" {
		t.Fatalf("expected month 2026-04, got %q", snap.Month)
	}
	if snap.UpdatedAt == "" {
		t.Fatal("expected non-empty updated_at")
	}
	raw, err := json.Marshal(snap)
	if err != nil {
		t.Fatal(err)
	}
	var decoded map[string]any
	if err := json.Unmarshal(raw, &decoded); err != nil {
		t.Fatal(err)
	}
	for _, key := range []string{"month", "updated_at", "today_expense_cents", "month_income_cents", "month_expense_cents", "month_balance_cents", "budget", "alerts"} {
		if _, ok := decoded[key]; !ok {
			t.Fatalf("missing expected widget snapshot key %q", key)
		}
	}
}
