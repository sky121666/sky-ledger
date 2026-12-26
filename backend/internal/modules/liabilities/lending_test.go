package liabilities

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/httpx"
)

func TestLendingStatusInvariantAndRepayGuard(t *testing.T) {
	d, err := db.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer d.Close()
	if _, err := d.RW.Exec("insert into accounts(id,name,type,initial_balance_cents,balance_cents) values(1,'现金','cash',100000,100000)"); err != nil {
		t.Fatal(err)
	}

	callSave := func(id int64, body string) (Lending, error) {
		var out Lending
		err := d.WithTx(t.Context(), func(tx *db.Tx) error {
			gc, _ := gin.CreateTestContext(httptest.NewRecorder())
			gc.Request = httptest.NewRequest(http.MethodPost, "/api/v1/liabilities/lendings", strings.NewReader(body))
			c := &httpx.C{Context: gc, DB: d, Q: tx, ID: id, Now: time.Now()}
			res, e := save(c, "lendings")
			if e != nil {
				return e
			}
			out = res.(Lending)
			return nil
		})
		return out, err
	}

	// 1. Create open lending.
	created, err := callSave(0, `{"direction":"lent","counterparty":"Alice","principal_cents":1000}`)
	if err != nil || created.Status != "open" || created.RemainingCents != 1000 {
		t.Fatalf("unexpected created lending: %+v err=%v", created, err)
	}

	// 2. Contradictory status/remaining combinations must be rejected.
	if _, err := callSave(0, `{"direction":"lent","counterparty":"Bad1","principal_cents":1000,"remaining_cents":500,"status":"settled"}`); err == nil {
		t.Fatal("expected error for settled with positive remaining_cents")
	}
	if _, err := callSave(0, `{"direction":"lent","counterparty":"Bad2","principal_cents":1000,"remaining_cents":0,"status":"open"}`); err == nil {
		t.Fatal("expected error for open with zero remaining_cents")
	}

	// 3. Updating status to settled zeroes remaining_cents.
	settled, err := callSave(created.ID, `{"status":"settled"}`)
	if err != nil || settled.Status != "settled" || settled.RemainingCents != 0 {
		t.Fatalf("expected settled with 0 remaining, got %+v err=%v", settled, err)
	}

	// 4. Reopening without positive remaining_cents is rejected.
	if _, err := callSave(created.ID, `{"status":"open"}`); err == nil {
		t.Fatal("expected error reopening settled lending with 0 remaining_cents")
	}

	// 5. Setting positive remaining_cents automatically reopens status.
	reopened, err := callSave(created.ID, `{"remaining_cents":400}`)
	if err != nil || reopened.Status != "open" || reopened.RemainingCents != 400 {
		t.Fatalf("expected reopened with 400 remaining, got %+v err=%v", reopened, err)
	}

	// 6. Setting remaining_cents to 0 automatically marks settled.
	settledAgain, err := callSave(created.ID, `{"remaining_cents":0}`)
	if err != nil || settledAgain.Status != "settled" || settledAgain.RemainingCents != 0 {
		t.Fatalf("expected settled with 0 remaining, got %+v err=%v", settledAgain, err)
	}

	// 7. repay() must reject non-open lending even if DB somehow has remaining_cents > 0.
	if _, err := d.RW.Exec("update lendings set remaining_cents=200,status='settled' where id=?", created.ID); err != nil {
		t.Fatal(err)
	}
	err = d.WithTx(t.Context(), func(tx *db.Tx) error {
		c := &httpx.C{DB: d, Q: tx, ID: created.ID, Now: time.Now()}
		_, e := repay(c, Payment{AmountCents: 100, AccountID: 1, OccurredOn: "2026-12-26"})
		return e
	})
	if err == nil {
		t.Fatal("expected repay to reject lending with status != open")
	}
}
