package ai

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/httpx"
)

func newAITestRouter(t *testing.T, now time.Time) (*gin.Engine, *db.DB) {
	t.Helper()
	gin.SetMode(gin.TestMode)
	d, err := db.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = d.Close() })
	r := gin.New()
	api := httpx.API{RouterGroup: r.Group("/api/v1"), DB: d, Scope: func(c *httpx.C) error { c.Now = now; return nil }}
	Register(api)
	return r, d
}

func doAIJSON(t *testing.T, r *gin.Engine, path, body string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodPost, path, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)
	return w
}

func TestQuickEntryMultiLocal(t *testing.T) {
	now := time.Date(2026, 12, 20, 10, 0, 0, 0, time.UTC)
	r, d := newAITestRouter(t, now)
	for _, stmt := range []string{
		"insert into categories(name,type) values('餐饮','expense'),('交通','expense'),('饮品','expense')",
		"insert into accounts(name,type) values('招行卡','credit')",
	} {
		if _, err := d.RW.Exec(stmt); err != nil {
			t.Fatal(err)
		}
	}

	// Single entry remains 100% backward compatible (no drafts field).
	w := doAIJSON(t, r, "/api/v1/ai/quick-entry", `{"text":"昨天午饭 28 元"}`)
	if w.Code != http.StatusOK {
		t.Fatalf("single status=%d body=%s", w.Code, w.Body.String())
	}
	var single map[string]any
	if err := json.Unmarshal(w.Body.Bytes(), &single); err != nil {
		t.Fatal(err)
	}
	if _, hasDrafts := single["drafts"]; hasDrafts {
		t.Fatalf("expected single entry to omit drafts, got %s", w.Body.String())
	}

	// Multi-entry local parsing with shared account clause.
	w = doAIJSON(t, r, "/api/v1/ai/quick-entry", `{"text":"早饭 12 块，打车 35，星巴克 28，都刷招行卡"}`)
	if w.Code != http.StatusOK {
		t.Fatalf("multi status=%d body=%s", w.Code, w.Body.String())
	}
	var multi struct {
		Source string  `json:"source"`
		Draft  Draft   `json:"draft"`
		Drafts []Draft `json:"drafts"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &multi); err != nil {
		t.Fatal(err)
	}
	if multi.Source != "local" || len(multi.Drafts) != 3 {
		t.Fatalf("expected 3 local drafts, got %+v", multi)
	}
	wantAmounts := []int64{1200, 3500, 2800}
	wantCats := []string{"餐饮", "交通", "饮品"}
	for i, item := range multi.Drafts {
		if item.AmountCents != wantAmounts[i] || item.SuggestedCategoryName != wantCats[i] || item.SuggestedAccountName != "招行卡" || item.OccurredOn != "2026-12-20" {
			t.Fatalf("draft[%d] unexpected: %+v", i, item)
		}
	}
	if multi.Draft.AmountCents != 1200 {
		t.Fatalf("expected primary draft to equal first item, got %+v", multi.Draft)
	}
}

func TestQuickEntryMultiAI(t *testing.T) {
	now := time.Date(2026, 12, 20, 10, 0, 0, 0, time.UTC)
	r, d := newAITestRouter(t, now)
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		content := "<think>split into 2</think>\n```json\n" +
			`{"drafts":[{"type":"expense","amount_cents":1200,"occurred_on":"2026-12-20","remark":"早饭","category_name":"餐饮","account_name":"招行卡"},{"type":"expense","amount_yuan":"35.50","occurred_on":"2026-12-20","remark":"打车","category_name":"交通","account_name":"招行卡"}]}` +
			"\n```"
		_ = json.NewEncoder(w).Encode(gin.H{"choices": []any{gin.H{"message": gin.H{"content": content}}}})
	}))
	defer upstream.Close()
	for _, stmt := range []string{
		"insert into categories(name,type) values('餐饮','expense'),('交通','expense')",
		"insert into accounts(name,type) values('招行卡','credit')",
		"insert into providers(name,base_url,model,api_key,is_default,allow_data_upload,allow_private_ip) values('mock','" + upstream.URL + "','gpt-test','sk-test',1,1,1)",
	} {
		if _, err := d.RW.Exec(stmt); err != nil {
			t.Fatal(err)
		}
	}

	w := doAIJSON(t, r, "/api/v1/ai/quick-entry", `{"text":"早饭 12，打车 35.5，招行卡"}`)
	if w.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", w.Code, w.Body.String())
	}
	var out struct {
		Source string  `json:"source"`
		Draft  Draft   `json:"draft"`
		Drafts []Draft `json:"drafts"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &out); err != nil {
		t.Fatal(err)
	}
	if out.Source != "ai" || len(out.Drafts) != 2 || out.Drafts[0].AmountCents != 1200 || out.Drafts[1].AmountCents != 3550 || out.Draft.AmountCents != 1200 {
		t.Fatalf("unexpected AI multi result: %+v", out)
	}
}

func TestReportSummaryLocalAndAI(t *testing.T) {
	now := time.Date(2026, 12, 20, 10, 0, 0, 0, time.UTC)
	r, d := newAITestRouter(t, now)
	for _, stmt := range []string{
		"insert into categories(id,name,type) values(1,'餐饮','expense'),(2,'工资','income')",
		"insert into accounts(id,name,type) values(1,'秘密银行卡','bank')",
		"insert into transactions(type,amount_cents,account_id,category_id,occurred_on,remark,exclude_from_stats,created_at,updated_at) values('income',1000000,1,2,'2026-12-05','绝密私人备注工资',0,'','')",
		"insert into transactions(type,amount_cents,account_id,category_id,occurred_on,remark,exclude_from_stats,created_at,updated_at) values('expense',320000,1,1,'2026-12-10','绝密私人备注餐饮',0,'','')",
		"insert into transactions(type,amount_cents,account_id,category_id,occurred_on,remark,exclude_from_stats,created_at,updated_at) values('expense',200000,1,1,'2026-11-10','上月餐饮',0,'','')",
		"insert into budgets(month,category_id,limit_cents) values('2026-12',NULL,300000)",
	} {
		if _, err := d.RW.Exec(stmt); err != nil {
			t.Fatal(err)
		}
	}

	// Invalid scope / future month -> 400
	if w := doAIJSON(t, r, "/api/v1/ai/report-summary", `{"scope":"week"}`); w.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for invalid scope, got %d", w.Code)
	}
	if w := doAIJSON(t, r, "/api/v1/ai/report-summary", `{"scope":"month","month":"2027-01"}`); w.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for future month, got %d", w.Code)
	}

	// Month local fallback (no provider configured)
	w := doAIJSON(t, r, "/api/v1/ai/report-summary", `{"scope":"month","month":"2026-12"}`)
	if w.Code != http.StatusOK {
		t.Fatalf("month local status=%d body=%s", w.Code, w.Body.String())
	}
	var localMonth ReportSummaryResponse
	if err := json.Unmarshal(w.Body.Bytes(), &localMonth); err != nil {
		t.Fatal(err)
	}
	if localMonth.Source != "local" || localMonth.Period != "2026-12" || !strings.Contains(localMonth.Headline, "¥6800.00") || len(localMonth.Highlights) < 2 || len(localMonth.Suggestions) == 0 {
		t.Fatalf("unexpected local month summary: %+v", localMonth)
	}

	// Year local fallback
	w = doAIJSON(t, r, "/api/v1/ai/report-summary", `{"scope":"year","year":"2026"}`)
	if w.Code != http.StatusOK {
		t.Fatalf("year local status=%d body=%s", w.Code, w.Body.String())
	}
	var localYear ReportSummaryResponse
	if err := json.Unmarshal(w.Body.Bytes(), &localYear); err != nil {
		t.Fatal(err)
	}
	if localYear.Source != "local" || localYear.Scope != "year" || localYear.Period != "2026" {
		t.Fatalf("unexpected local year summary: %+v", localYear)
	}

	// AI provider mock: verify zero raw remark/account leakage + graceful degradation on upstream error
	var calls atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		bodyBytes, _ := io.ReadAll(req.Body)
		payload := string(bodyBytes)
		if strings.Contains(payload, "绝密私人备注") || strings.Contains(payload, "秘密银行卡") {
			t.Errorf("sensitive ledger details leaked to AI prompt: %s", payload)
		}
		if calls.Add(1) == 1 {
			_ = json.NewEncoder(w).Encode(gin.H{"choices": []any{gin.H{"message": gin.H{
				"content": `{"headline":"本月净结余 ¥6800.00，超出预算 ¥200.00","highlights":["总收入 ¥10000.00，净支出 ¥3200.00"],"suggestions":["控制餐饮开支回到预算内"]}`,
			}}}})
			return
		}
		w.WriteHeader(http.StatusInternalServerError)
	}))
	defer upstream.Close()
	if _, err := d.RW.Exec("insert into providers(name,base_url,model,api_key,is_default,allow_data_upload,allow_private_ip) values('mock',?,'gpt-test','sk-test',1,1,1)", upstream.URL); err != nil {
		t.Fatal(err)
	}

	w = doAIJSON(t, r, "/api/v1/ai/report-summary", `{"scope":"month","month":"2026-12"}`)
	var aiRes ReportSummaryResponse
	if err := json.Unmarshal(w.Body.Bytes(), &aiRes); err != nil || aiRes.Source != "ai" || !strings.Contains(aiRes.Headline, "¥6800.00") {
		t.Fatalf("expected AI summary, got status=%d body=%s", w.Code, w.Body.String())
	}

	// Second call hits 500 -> degrades to local with 200 OK
	w = doAIJSON(t, r, "/api/v1/ai/report-summary", `{"scope":"month","month":"2026-12"}`)
	var fallbackRes ReportSummaryResponse
	if w.Code != http.StatusOK || json.Unmarshal(w.Body.Bytes(), &fallbackRes) != nil || fallbackRes.Source != "local" {
		t.Fatalf("expected graceful local fallback, got status=%d body=%s", w.Code, w.Body.String())
	}

	// ai_enabled = false -> never calls upstream, returns local
	before := calls.Load()
	if _, err := d.RW.Exec(`insert into preferences(id,body) values(1,'{"ai_enabled":false}') on conflict(id) do update set body=excluded.body`); err != nil {
		t.Fatal(err)
	}
	w = doAIJSON(t, r, "/api/v1/ai/report-summary", `{"scope":"month","month":"2026-12"}`)
	if w.Code != http.StatusOK || calls.Load() != before {
		t.Fatalf("expected no upstream call when ai_enabled=false, status=%d calls=%d->%d", w.Code, before, calls.Load())
	}
}
