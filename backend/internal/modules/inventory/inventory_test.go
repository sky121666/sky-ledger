package inventory

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/httpx"

	"github.com/gin-gonic/gin"
)

func openInventoryTestDB(t *testing.T) *db.DB {
	t.Helper()
	d, err := db.Open(filepath.Join(t.TempDir(), "inventory.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = d.Close() })
	return d
}

func TestBatchClassifyAndItemSummarize(t *testing.T) {
	cases := []struct {
		expires string
		want    string
		days    *int
		wantErr bool
	}{
		{"", "no_expiry", nil, false},
		{"2026-03-10", "expired", ptrInt(-5), false},
		{"2026-03-15", "expiring_soon", ptrInt(0), false},
		{"2026-03-22", "expiring_soon", ptrInt(7), false},
		{"2026-03-23", "future", ptrInt(8), false},
		{"invalid-date", "", nil, true},
	}
	for _, tc := range cases {
		b := Batch{ExpiresOn: tc.expires}
		err := b.classify("2026-03-15")
		if (err != nil) != tc.wantErr {
			t.Fatalf("classify(%q) err=%v wantErr=%v", tc.expires, err, tc.wantErr)
		}
		if tc.wantErr {
			continue
		}
		if b.Status != tc.want {
			t.Fatalf("classify(%q) status=%q want=%q", tc.expires, b.Status, tc.want)
		}
		if tc.days == nil && b.DaysUntilExpiry != nil || tc.days != nil && (b.DaysUntilExpiry == nil || *b.DaysUntilExpiry != *tc.days) {
			t.Fatalf("classify(%q) days=%v want=%v", tc.expires, b.DaysUntilExpiry, tc.days)
		}
	}

	item := Item{Name: "牛奶"}
	item.summarize([]Batch{
		{Quantity: 0, ExpiresOn: "2026-03-01", Status: "expired"},
		{Quantity: 2, ExpiresOn: "2026-03-18", Status: "expiring_soon"},
		{Quantity: 3, ExpiresOn: "2026-04-01", Status: "future"},
	})
	if item.TotalQuantity != 5 || item.EarliestExpiry != "2026-03-18" || item.UrgencyStatus != "expiring_soon" {
		t.Fatalf("unexpected summarize: %+v", item)
	}
}

func ptrInt(v int) *int { return &v }

func TestShoppingReceiptValidateAndAllocations(t *testing.T) {
	valid := func() ShoppingReceipt {
		return ShoppingReceipt{
			AccountID:     1,
			OccurredOn:    "2026-03-15",
			Merchant:      "盒马",
			AmountCents:   100,
			DiscountCents: 20,
			Items: []ShoppingLine{
				{Name: "苹果", Quantity: 1, Unit: "袋", AmountCents: 40, CategoryID: 1},
				{Name: "牛奶", Quantity: 2, Unit: "盒", AmountCents: 40, CategoryID: 2, Stock: true, ExpiresOn: "2026-03-25"},
				{Name: "纸巾", Quantity: 1, Unit: "提", AmountCents: 40, CategoryID: 3},
			},
		}
	}

	// Prorating 100 cents across three equal 40-cent categories (total 120, discount 20):
	// Each gets floor(40*100/120)=33 with remainder 40; residual 1 cent goes to first category in receipt order.
	r := valid()
	if err := r.validate(); err != nil {
		t.Fatal(err)
	}
	alloc := r.allocations()
	if len(alloc) != 3 || alloc[0].AmountCents != 34 || alloc[1].AmountCents != 33 || alloc[2].AmountCents != 33 {
		t.Fatalf("unexpected allocations: %+v", alloc)
	}

	// Large values near maxShoppingCents must not overflow 64-bit multiplication.
	big := ShoppingReceipt{
		AccountID:     1,
		OccurredOn:    "2026-03-15",
		Merchant:      "大额采购",
		AmountCents:   1_000_000_000_000,
		DiscountCents: 1_000_000_000_000,
		Items: []ShoppingLine{
			{Name: "A", Quantity: 1, Unit: "件", AmountCents: 1_000_000_000_001, CategoryID: 1},
			{Name: "B", Quantity: 1, Unit: "件", AmountCents: 999_999_999_999, CategoryID: 2},
		},
	}
	if err := big.validate(); err != nil {
		t.Fatal(err)
	}
	bigAlloc := big.allocations()
	if len(bigAlloc) != 2 || bigAlloc[0].AmountCents+bigAlloc[1].AmountCents != big.AmountCents {
		t.Fatalf("big allocation sum mismatch: %+v", bigAlloc)
	}

	// Error paths.
	badCases := []func(*ShoppingReceipt){
		func(s *ShoppingReceipt) { s.AmountCents = 0 },
		func(s *ShoppingReceipt) { s.AmountCents = maxShoppingCents + 1 },
		func(s *ShoppingReceipt) { s.DiscountCents = -1 },
		func(s *ShoppingReceipt) { s.AmountCents = 99 }, // sum - discount != amount
		func(s *ShoppingReceipt) { s.ImageSHA256 = "not-a-sha256" },
		func(s *ShoppingReceipt) { s.OccurredOn = "2026/03/15" },
		func(s *ShoppingReceipt) { s.Items[0].Quantity = 1.2345 }, // >3 decimal places
		func(s *ShoppingReceipt) { s.Items[0].ExpiresOn = "2026-04-01" }, // !Stock with ExpiresOn
		func(s *ShoppingReceipt) { s.Items[0].ItemID = 9 }, // !Stock with ItemID
	}
	for i, mutate := range badCases {
		c := valid()
		mutate(&c)
		if err := c.validate(); err == nil {
			t.Fatalf("badCase[%d] expected validation error", i)
		}
	}
}

func TestInventoryHTTPAndShoppingReserveIdempotency(t *testing.T) {
	d := openInventoryTestDB(t)
	gin.SetMode(gin.TestMode)
	r := gin.New()
	now := time.Date(2026, 3, 15, 10, 0, 0, 0, time.UTC)
	Register(httpx.API{
		RouterGroup: r.Group("/api/v1"),
		DB:          d,
		Scope:       func(c *httpx.C) error { c.Now = now; return nil },
	})

	do := func(method, path, body string, want int) []byte {
		t.Helper()
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest(method, path, strings.NewReader(body)))
		if w.Code != want {
			t.Fatalf("%s %s: got %d want %d body=%s", method, path, w.Code, want, w.Body.String())
		}
		return w.Body.Bytes()
	}

	// Create medicine item and expiring batch.
	var item Item
	_ = json.Unmarshal(do(http.MethodPost, "/api/v1/inventory/items", `{"name":"布洛芬","category":"医药","is_medicine":true,"unit":"盒"}`, 201), &item)
	do(http.MethodPost, "/api/v1/inventory/items/"+strconv.FormatInt(item.ID, 10)+"/restock", `{"quantity":2,"expires_on":"2026-03-18"}`, 200)

	var listed struct {
		Items  []Item         `json:"items"`
		Counts map[string]int `json:"counts"`
	}
	_ = json.Unmarshal(do(http.MethodGet, "/api/v1/inventory?tab=expiring&q=布洛芬", "", 200), &listed)
	if len(listed.Items) != 1 || listed.Counts["medicine"] != 1 || listed.Counts["expiring"] != 1 {
		t.Fatalf("unexpected inventory list: %+v", listed)
	}

	// Reserve shopping receipt idempotency.
	accID, err := db.Insert(d.RW, "insert into accounts(name,type,initial_balance_cents,balance_cents) values('现金','cash',50000,50000)")
	if err != nil {
		t.Fatal(err)
	}
	receipt := ShoppingReceipt{
		AccountID:  accID,
		OccurredOn: "2026-03-15",
		Merchant:   "山姆",
		AmountCents: 3500,
		Items:      []ShoppingLine{{Name: "纸巾", Quantity: 1, Unit: "提", AmountCents: 3500, CategoryID: 1}},
	}
	c := &httpx.C{Q: d.RW, DB: d, Now: now}
	txID, err := reserveShopping(c, "req-1", receipt)
	if err != nil || txID != 0 {
		t.Fatalf("first reserveShopping got txID=%d err=%v", txID, err)
	}
	createdTx, err := db.Insert(d.RW, `insert into transactions(type,amount_cents,account_id,client_key,occurred_on,created_at,updated_at)
		values('expense',3500,?,'shopping:req-1','2026-03-15','','')`, accID)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := d.RW.Exec("update shopping_receipts set transaction_id=? where request_key='req-1'", createdTx); err != nil {
		t.Fatal(err)
	}

	// Same key + same payload replays existing transaction_id.
	replayID, err := reserveShopping(c, "req-1", receipt)
	if err != nil || replayID != createdTx {
		t.Fatalf("replay got id=%d want=%d err=%v", replayID, createdTx, err)
	}
	// Same key + modified payload -> conflict.
	modified := receipt
	modified.AmountCents = 3600
	modified.Items = []ShoppingLine{{Name: "纸巾", Quantity: 1, Unit: "提", AmountCents: 3600, CategoryID: 1}}
	if _, err := reserveShopping(c, "req-1", modified); err == nil {
		t.Fatal("expected conflict for modified shopping receipt retry")
	}
}
