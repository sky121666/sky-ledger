package webhooks

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/httpx"

	"github.com/gin-gonic/gin"
)

func openWebhooksTestDB(t *testing.T) *db.DB {
	t.Helper()
	d, err := db.Open(filepath.Join(t.TempDir(), "webhooks.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = d.Close() })
	return d
}

func TestParseAmountStringBoundaries(t *testing.T) {
	valid := []struct {
		raw  string
		want int64
	}{
		{"12.34", 1234},
		{"¥1,234.5", 123450},
		{"￥99元", 9900},
		{"+0.01", 1},
		{".5", 50},
		{"100", 10000},
	}
	for _, tc := range valid {
		got, err := parseAmountString(tc.raw)
		if err != nil || got != tc.want {
			t.Fatalf("parseAmountString(%q) = (%d, %v), want (%d, nil)", tc.raw, got, err, tc.want)
		}
	}

	invalid := []string{"", " ", "0", "0.00", "-10", "12.345", "abc", "12.3.4", "99999999999999999999"}
	for _, raw := range invalid {
		if got, err := parseAmountString(raw); err == nil {
			t.Fatalf("parseAmountString(%q) expected error, got %d", raw, got)
		}
	}
}

func TestTokenLifecycleAndExtractBearer(t *testing.T) {
	d := openWebhooksTestDB(t)
	accID, err := db.Insert(d.RW, "insert into accounts(name,type,initial_balance_cents,balance_cents) values('支付宝','wallet',10000,10000)")
	if err != nil {
		t.Fatal(err)
	}
	archivedID, err := db.Insert(d.RW, "insert into accounts(name,type,initial_balance_cents,balance_cents,is_archived) values('旧卡','bank',0,0,1)")
	if err != nil {
		t.Fatal(err)
	}

	gin.SetMode(gin.TestMode)
	r := gin.New()
	Register(httpx.API{RouterGroup: r.Group("/api/v1"), DB: d})

	do := func(method, path, body string, want int) []byte {
		t.Helper()
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest(method, path, strings.NewReader(body)))
		if w.Code != want {
			t.Fatalf("%s %s: got %d want %d body=%s", method, path, w.Code, want, w.Body.String())
		}
		return w.Body.Bytes()
	}

	// Invalid inputs.
	do(http.MethodPost, "/api/v1/webhooks/tokens", `{"name":"  "}`, 400)
	do(http.MethodPost, "/api/v1/webhooks/tokens", `{"name":"归档","default_account_id":`+strconv.FormatInt(archivedID, 10)+`}`, 400)

	// Create valid token.
	var created struct {
		Token string `json:"token"`
		Item  Token  `json:"item"`
	}
	_ = json.Unmarshal(do(http.MethodPost, "/api/v1/webhooks/tokens", `{"name":"快捷指令","default_account_id":`+strconv.FormatInt(accID, 10)+`}`, 201), &created)
	if !strings.HasPrefix(created.Token, tokenPrefix) || !created.Item.Enabled || created.Item.DefaultAccountID != accID {
		t.Fatalf("unexpected created token: %+v", created)
	}

	// Active lookup succeeds, bad prefix fails.
	tok, err := findActiveByPlain(d.RO, created.Token, false)
	if err != nil || tok.ID != created.Item.ID {
		t.Fatalf("findActiveByPlain failed: %+v %v", tok, err)
	}
	if _, err := findActiveByPlain(d.RO, "invalid_prefix", false); err == nil {
		t.Fatal("expected 401 for bad token prefix")
	}

	// Patch: disable token -> findActiveByPlain must reject.
	do(http.MethodPatch, "/api/v1/webhooks/tokens/"+strconv.FormatInt(created.Item.ID, 10), `{"name":"已停用","enabled":false}`, 200)
	if _, err := findActiveByPlain(d.RO, created.Token, false); err == nil {
		t.Fatal("expected disabled token to be rejected")
	}

	// extractBearer prefers Authorization: Bearer over X-Webhook-Token.
	ctx1, _ := gin.CreateTestContext(httptest.NewRecorder())
	ctx1.Request = httptest.NewRequest(http.MethodPost, "/", nil)
	ctx1.Request.Header.Set("Authorization", "Bearer sky_wh_abc")
	ctx1.Request.Header.Set("X-Webhook-Token", "sky_wh_xyz")
	if got := extractBearer(&httpx.C{Context: ctx1}); got != "sky_wh_abc" {
		t.Fatalf("extractBearer got %q", got)
	}
	ctx2, _ := gin.CreateTestContext(httptest.NewRecorder())
	ctx2.Request = httptest.NewRequest(http.MethodPost, "/", nil)
	ctx2.Request.Header.Set("X-Webhook-Token", "sky_wh_xyz")
	if got := extractBearer(&httpx.C{Context: ctx2}); got != "sky_wh_xyz" {
		t.Fatalf("extractBearer fallback got %q", got)
	}
}

func TestAccountAndCategoryResolution(t *testing.T) {
	d := openWebhooksTestDB(t)
	a1, _ := db.Insert(d.RW, "insert into accounts(name,type,initial_balance_cents,balance_cents,sort_order) values('招行','bank',0,0,1)")
	_, _ = db.Insert(d.RW, "insert into accounts(name,type,initial_balance_cents,balance_cents,sort_order) values('重复账户','cash',0,0,2)")
	_, _ = db.Insert(d.RW, "insert into accounts(name,type,initial_balance_cents,balance_cents,sort_order) values('重复账户','cash',0,0,3)")
	catID, _ := db.Insert(d.RW, "insert into categories(name,type,icon,sort_order) values('餐饮','expense','utensils',1)")

	// Explicit by name.
	if id, err := (QuickRecordInput{AccountName: "招行"}).explicitAccount(d.RO); err != nil || id != a1 {
		t.Fatalf("explicitAccount by name got (%d, %v)", id, err)
	}
	// Duplicate name must fail.
	if _, err := (QuickRecordInput{AccountName: "重复账户"}).explicitAccount(d.RO); err == nil {
		t.Fatal("expected error for duplicate account name")
	}
	// Mismatched ID + Name must fail.
	if _, err := (QuickRecordInput{AccountID: &a1, AccountName: "其他"}).explicitAccount(d.RO); err == nil {
		t.Fatal("expected error for mismatched account ID and name")
	}
	// Fallback picks first active account when default=0.
	if id, err := fallbackAccount(d.RO, nil, 0); err != nil || id != a1 {
		t.Fatalf("fallbackAccount got (%d, %v)", id, err)
	}
	// Category resolution.
	if got := resolveCategoryID(d.RO, "transfer", &catID, "餐饮"); got != nil {
		t.Fatalf("transfer should resolve nil category, got %v", *got)
	}
	if got := resolveCategoryID(d.RO, "expense", nil, "餐饮"); got == nil || *got != catID {
		t.Fatalf("resolveCategoryID by name got %v want %d", got, catID)
	}
}

func TestPendingRecordsConcurrencyRace(t *testing.T) {
	p := &pendingRecords{active: make(map[recordKey]chan struct{})}
	in := QuickRecordInput{ClientKey: "ck-1", ExternalSource: "shortcuts", ExternalRef: "ref-1"}

	release1, waited1, err := p.acquire(context.Background(), "main", in, "")
	if err != nil || waited1 {
		t.Fatalf("first acquire: waited=%v err=%v", waited1, err)
	}

	// Second caller on same key blocks until release1, then proceeds with waited=true.
	var wg sync.WaitGroup
	var waited2 bool
	wg.Add(1)
	go func() {
		defer wg.Done()
		rel, w, err := p.acquire(context.Background(), "main", in, "")
		if err != nil {
			t.Errorf("second acquire failed: %v", err)
			return
		}
		waited2 = w
		rel()
	}()

	// Different book does not block.
	relOther, waitedOther, err := p.acquire(context.Background(), "book-2", in, "")
	if err != nil || waitedOther {
		t.Fatalf("other book acquire: waited=%v err=%v", waitedOther, err)
	}
	relOther()

	// Canceled context aborts waiting immediately.
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Millisecond)
	defer cancel()
	if _, _, err := p.acquire(ctx, "main", in, ""); err == nil {
		t.Fatal("expected context deadline error while key is held")
	}

	release1()
	wg.Wait()
	if !waited2 {
		t.Fatal("expected second caller to wait for first release")
	}
}
