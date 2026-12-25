package accounts

import (
	"encoding/json"
	"math"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"

	"github.com/gin-gonic/gin"
)

func openAccountsTestDB(t *testing.T) *db.DB {
	t.Helper()
	d, err := db.Open(filepath.Join(t.TempDir(), "accounts.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = d.Close() })
	return d
}

func setupAccountsRouter(t *testing.T, d *db.DB) *gin.Engine {
	t.Helper()
	gin.SetMode(gin.TestMode)
	r := gin.New()
	Register(httpx.API{
		RouterGroup: r.Group("/api/v1"),
		DB:          d,
		Scope: func(c *httpx.C) error {
			c.Now = time.Date(2026, 3, 15, 10, 0, 0, 0, time.UTC)
			return nil
		},
	})
	return r
}

func TestPostAndAdjustBoundaries(t *testing.T) {
	d := openAccountsTestDB(t)
	now := time.Date(2026, 3, 15, 10, 0, 0, 0, time.UTC)

	bankID, err := db.Insert(d.RW, "insert into accounts(name,type,initial_balance_cents,balance_cents) values('招行','bank',10000,10000)")
	if err != nil {
		t.Fatal(err)
	}
	creditID, err := db.Insert(d.RW, "insert into accounts(name,type,initial_balance_cents,balance_cents,credit_limit_cents) values('信用卡','credit',5000,5000,200000)")
	if err != nil {
		t.Fatal(err)
	}

	// Asset posting updates balance and writes account_logs.
	c := &httpx.C{Q: d.RW, DB: d, Now: now}
	if err := Post(c, bankID, -2500, Log{Type: "expense", OccurredOn: "2026-03-15", Remark: "午餐"}); err != nil {
		t.Fatal(err)
	}
	bank, err := Get(d.RO, bankID)
	if err != nil || bank.BalanceCents != 7500 {
		t.Fatalf("bank balance got %d, err=%v", bank.BalanceCents, err)
	}

	// Credit account inverts sign for non-adjustment postings: expense (-1200) increases debt (+1200).
	if err := Post(c, creditID, -1200, Log{Type: "expense", OccurredOn: "2026-03-15", Remark: "咖啡"}); err != nil {
		t.Fatal(err)
	}
	credit, err := Get(d.RO, creditID)
	if err != nil || credit.BalanceCents != 6200 {
		t.Fatalf("credit balance got %d, err=%v", credit.BalanceCents, err)
	}

	// Boundary error paths: math.MinInt64 on debt, negative debt on adjustment, overflow, bad date.
	if err := Post(c, creditID, math.MinInt64, Log{Type: "expense", OccurredOn: "2026-03-15"}); err == nil {
		t.Fatal("expected error for math.MinInt64 on debt account")
	}
	if err := Post(c, creditID, -7000, Log{Type: "adjustment", OccurredOn: "2026-03-15"}); err == nil {
		t.Fatal("expected error when adjustment makes debt balance negative")
	}
	if err := Post(c, bankID, math.MaxInt64, Log{Type: "income", OccurredOn: "2026-03-15"}); err == nil {
		t.Fatal("expected overflow error on money.Add")
	}
	if err := Post(c, bankID, 100, Log{Type: "income", OccurredOn: "bad-date"}); err == nil {
		t.Fatal("expected invalid date error")
	}

	// HTTP adjust endpoint tests.
	r := setupAccountsRouter(t, d)
	req := httptest.NewRequest(http.MethodPost, "/api/v1/accounts/1/adjust", strings.NewReader(`{"target_balance_cents":9000,"occurred_on":"2026-03-15","remark":"对账"}`))
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)
	if w.Code != 200 {
		t.Fatalf("adjust status=%d body=%s", w.Code, w.Body.String())
	}
	var updated Account
	if err := json.Unmarshal(w.Body.Bytes(), &updated); err != nil || updated.BalanceCents != 9000 {
		t.Fatalf("adjusted balance got %d, err=%v", updated.BalanceCents, err)
	}

	// Missing target_balance_cents -> 400.
	w = httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/api/v1/accounts/1/adjust", strings.NewReader(`{"occurred_on":"2026-03-15"}`)))
	if w.Code != 400 {
		t.Fatalf("expected 400 for missing target_balance_cents, got %d", w.Code)
	}
}

func TestNetWorthAndLendings(t *testing.T) {
	d := openAccountsTestDB(t)
	stmts := []string{
		"insert into accounts(name,type,initial_balance_cents,balance_cents,is_archived) values('现金','cash',10000,15000,0)",
		"insert into accounts(name,type,initial_balance_cents,balance_cents,is_archived) values('归档卡','bank',99999,99999,1)",
		"insert into accounts(name,type,initial_balance_cents,balance_cents,is_archived) values('信用卡','credit',0,4000,0)",
		"insert into lendings(direction,counterparty,principal_cents,remaining_cents,status) values('lent','张三',3000,2500,'open')",
		"insert into lendings(direction,counterparty,principal_cents,remaining_cents,status) values('borrowed','李四',1000,1000,'open')",
		"insert into lendings(direction,counterparty,principal_cents,remaining_cents,status) values('lent','已结清',5000,5000,'closed')",
	}
	for _, s := range stmts {
		if _, err := d.RW.Exec(s); err != nil {
			t.Fatal(err)
		}
	}

	base, err := Net(d.RO, false)
	if err != nil {
		t.Fatal(err)
	}
	if base.TotalAssetsCents != 15000 || base.TotalLiabilitiesCents != 4000 || base.NetAssetsCents != 11000 {
		t.Fatalf("unexpected base worth: %+v", base)
	}

	full, err := Net(d.RO, true)
	if err != nil {
		t.Fatal(err)
	}
	if full.LendingReceivableCents != 2500 || full.LendingPayableCents != 1000 ||
		full.TotalAssetsCents != 17500 || full.TotalLiabilitiesCents != 5000 || full.NetAssetsCents != 12500 {
		t.Fatalf("unexpected full worth: %+v", full)
	}
}

func TestAssetMathTradeAndFX(t *testing.T) {
	// roundProduct checks.
	if got, err := roundProduct(3, 5, 2); err != nil || got != 8 {
		t.Fatalf("roundProduct(3,5,2) = %d, %v (want 8)", got, err)
	}
	if _, err := roundProduct(-1, 5, 2); err == nil {
		t.Fatal("expected error for negative input")
	}
	if _, err := roundProduct(assetMax, 2, 1); err == nil {
		t.Fatal("expected range error for overflow above assetMax")
	}

	cashID := int64(2)
	// Buy 2.000000 shares @ 100.00 (10000 cents) with 500 cents fee => gross 20000, net 20500, market 20000, adj -500.
	p, post, err := applyTrade(position{}, trade{
		assetOrder:     assetOrder{AccountID: 1, CashAccountID: &cashID, Kind: "buy", OccurredOn: "2026-03-01"},
		Symbol:         "AAPL",
		QuantityMicros: 2_000_000,
		PriceCents:     10000,
		FeeCents:       500,
	})
	if err != nil {
		t.Fatal(err)
	}
	if p.CostCents != 20500 || p.MarketCents != 20000 || p.UnrealizedCents != -500 || post.Adjustment != -500 {
		t.Fatalf("unexpected buy result: pos=%+v post=%+v", p, post)
	}

	// Price update to 120.00 (12000 cents) => market 24000, unrealized +3500, adj +4000.
	p, post, err = applyTrade(p, trade{
		assetOrder: assetOrder{AccountID: 1, Kind: "price", OccurredOn: "2026-03-02"},
		Symbol:     "AAPL",
		PriceCents: 12000,
	})
	if err != nil {
		t.Fatal(err)
	}
	if p.MarketCents != 24000 || p.UnrealizedCents != 3500 || post.Adjustment != 4000 {
		t.Fatalf("unexpected price update: pos=%+v post=%+v", p, post)
	}

	// Partial sell 1.000000 share @ 120.00 with 200 cents fee => cost 10250, proceeds 11800, realized +1550.
	p, _, err = applyTrade(p, trade{
		assetOrder:     assetOrder{AccountID: 1, CashAccountID: &cashID, Kind: "sell", OccurredOn: "2026-03-03"},
		Symbol:         "AAPL",
		QuantityMicros: 1_000_000,
		PriceCents:     12000,
		FeeCents:       200,
	})
	if err != nil {
		t.Fatal(err)
	}
	if p.QuantityMicros != 1_000_000 || p.CostCents != 10250 || p.RealizedCents != 1550 {
		t.Fatalf("unexpected sell result: %+v", p)
	}

	// Error cases: oversell, date regression, fee >= gross.
	if _, _, err := applyTrade(p, trade{
		assetOrder:     assetOrder{AccountID: 1, CashAccountID: &cashID, Kind: "sell", OccurredOn: "2026-03-04"},
		Symbol:         "AAPL",
		QuantityMicros: 2_000_000,
		PriceCents:     12000,
	}); err == nil {
		t.Fatal("expected oversell error")
	}
	if _, _, err := applyTrade(p, trade{
		assetOrder: assetOrder{AccountID: 1, Kind: "price", OccurredOn: "2026-03-01"},
		Symbol:     "AAPL",
		PriceCents: 12000,
	}); err == nil {
		t.Fatal("expected date regression error")
	}

	// FX exchange and redeem.
	fxBal := map[string]currencyBalance{}
	if _, err := applyFX(fxBal, fxEntry{
		fxInput: fxInput{assetOrder: assetOrder{AccountID: 1, CashAccountID: &cashID, Kind: "exchange", OccurredOn: "2026-03-01"}, OriginalCents: 10000},
		Quote:   Quote{Currency: "USD", RateE8: 720_000_000, RateOn: "2026-03-01", Source: "manual"},
	}); err != nil {
		t.Fatal(err)
	}
	if fxBal["USD"].CostCents != 72000 {
		t.Fatalf("expected USD cost 72000, got %d", fxBal["USD"].CostCents)
	}
	post, err = applyFX(fxBal, fxEntry{
		fxInput: fxInput{assetOrder: assetOrder{AccountID: 1, CashAccountID: &cashID, Kind: "redeem", OccurredOn: "2026-03-05"}, OriginalCents: 5000},
		Quote:   Quote{Currency: "USD", RateE8: 740_000_000, RateOn: "2026-03-05", Source: "manual"},
	})
	if err != nil {
		t.Fatal(err)
	}
	// 50 USD redeemed @ 7.40 = 37000 vs cost 36000 => realized +1000.
	if post.Adjustment != 1000 || fxBal["USD"].RealizedCents != 1000 || fxBal["USD"].OriginalCents != 5000 {
		t.Fatalf("unexpected fx redeem: post=%+v bal=%+v", post, fxBal["USD"])
	}
	// Redeem more than available -> error.
	if _, err := applyFX(fxBal, fxEntry{
		fxInput: fxInput{assetOrder: assetOrder{AccountID: 1, CashAccountID: &cashID, Kind: "redeem", OccurredOn: "2026-03-06"}, OriginalCents: 6000},
		Quote:   Quote{Currency: "USD", RateE8: 740_000_000, RateOn: "2026-03-06", Source: "manual"},
	}); err == nil {
		t.Fatal("expected over-redeem error")
	}
}

func TestAccountHTTPCreateIdempotencyAndProtect(t *testing.T) {
	d := openAccountsTestDB(t)
	r := setupAccountsRouter(t, d)

	// Create with Idempotency-Key replays the same account ID.
	makeReq := func(body, key string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, "/api/v1/accounts", strings.NewReader(body))
		if key != "" {
			req.Header.Set("Idempotency-Key", key)
		}
		w := httptest.NewRecorder()
		r.ServeHTTP(w, req)
		return w
	}

	w1 := makeReq(`{"name":"微信钱包","type":"wallet","initial_balance_cents":5000}`, "acc-key-1")
	if w1.Code != 201 {
		t.Fatalf("create status=%d body=%s", w1.Code, w1.Body.String())
	}
	var a1, a2 Account
	_ = json.Unmarshal(w1.Body.Bytes(), &a1)
	w2 := makeReq(`{"name":"微信钱包","type":"wallet","initial_balance_cents":5000}`, "acc-key-1")
	if w2.Code != 201 {
		t.Fatalf("replay status=%d body=%s", w2.Code, w2.Body.String())
	}
	_ = json.Unmarshal(w2.Body.Bytes(), &a2)
	if a1.ID != a2.ID || a1.BalanceCents != 5000 {
		t.Fatalf("idempotency mismatch: a1=%+v a2=%+v", a1, a2)
	}

	// Negative initial balance for credit account must be rejected.
	wNeg := makeReq(`{"name":"坏信用卡","type":"credit","initial_balance_cents":-100}`, "")
	if wNeg.Code != 400 {
		t.Fatalf("expected 400 for negative debt initial balance, got %d", wNeg.Code)
	}

	// Add a log, then attempt to switch asset->debt type -> 409 Conflict.
	c := &httpx.C{Q: d.RW, DB: d, Now: time.Date(2026, 3, 15, 10, 0, 0, 0, time.UTC)}
	if err := Post(c, a1.ID, 100, Log{Type: "income", OccurredOn: "2026-03-15"}); err != nil {
		t.Fatal(err)
	}
	wSwitch := httptest.NewRecorder()
	r.ServeHTTP(wSwitch, httptest.NewRequest(http.MethodPut, "/api/v1/accounts/1", strings.NewReader(`{"type":"credit"}`)))
	if wSwitch.Code != 409 {
		t.Fatalf("expected 409 when switching asset/debt with logs, got %d body=%s", wSwitch.Code, wSwitch.Body.String())
	}

	// Verify errs type sanity for Debt helper.
	if !Debt("credit") || !Debt("loan") || Debt("bank") || Debt("cash") {
		t.Fatal("Debt() classification mismatch")
	}
	if err := assetRange(); err.(*errs.AppError).Status != 400 {
		t.Fatal("unexpected assetRange error status")
	}
}
