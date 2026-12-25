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

func TestInsightLocalCalendar(t *testing.T) {
	now := time.Date(2024, 3, 31, 0, 0, 0, 0, time.UTC)
	for _, tc := range []struct{ q, metric, keyword, start, end string }{
		{"上个月外卖花了多少钱？", "expense", "外卖", "2024-02-01", "2024-02-29"},
		{"帮我查一下今年结余多少？", "balance", "", "2024-01-01", "2024-03-31"},
		{"近7天收入多少", "income", "", "2024-03-25", "2024-03-31"},
		{"上周餐饮支出几笔？", "expense", "餐饮", "2024-03-18", "2024-03-24"},
		{"2023年12月工资收入", "income", "工资", "2023-12-01", "2023-12-31"},
		{"2024-02-29花费多少钱", "expense", "", "2024-02-29", "2024-02-29"},
		{"昨天咖啡消费了多少钱？", "expense", "咖啡", "2024-03-30", "2024-03-30"},
		{"去年收入多少", "income", "", "2023-01-01", "2023-12-31"},
	} {
		got, ok := localIntent(now, tc.q)
		if !ok || got != (queryIntent{intentFields{tc.metric, tc.keyword}, tc.start, tc.end}) {
			t.Errorf("%s => %#v valid=%v", tc.q, got, ok)
		}
	}
	for _, s := range []string{"2024-02-30支出", "上月与本月支出", "明天", "2024年5月支出"} {
		if _, ok := localIntent(now, s); ok {
			t.Errorf("accepted %s", s)
		}
	}
}

func TestInsightModelInputAllowlist(t *testing.T) {
	for _, s := range []string{
		`{"period":"today","metric":"expense","keyword":"", "sql":"select 1"}`,
		`{"period":"today","metric":"expense","keyword":"", "amount_cents":999}`,
		`{"period":"all_time","metric":"expense","keyword":""}`,
		`{"period":"today","metric":"update","keyword":""}`,
		`{"period":"today","metric":"expense","keyword":"不在问题中"}`,
		`{"period":"today","metric":"expense","keyword":null}`,
		`{"period":"today","metric":"expense","keyword":""}{}`,
		`DELETE FROM transactions`,
	} {
		if _, ok := parseInsightResponse(time.Now(), "本月外卖花了多少钱", s); ok {
			t.Errorf("accepted %s", s)
		}
	}
}

func TestInsightUploadRequiresBothConsents(t *testing.T) {
	d, err := db.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer d.Close()
	var calls atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		if !strings.Contains(string(b), "上个月外卖花了多少钱") || strings.Contains(string(b), "私密分类") || strings.Contains(string(b), "私密账户") || strings.Contains(string(b), "私密备注") {
			t.Errorf("unexpected provider payload %s", b)
		}
		content := `{"metric":"expense","period":"this_month","keyword":"外卖"}`
		if calls.Add(1) > 1 {
			content = `{"period":"today","metric":"expense","keyword":"","sql":"DELETE FROM transactions"}`
		}
		json.NewEncoder(w).Encode(gin.H{"choices": []any{gin.H{"message": gin.H{"content": content}}}})
	}))
	defer upstream.Close()
	for _, stmt := range []string{
		"insert into categories(name,type) values('私密分类','expense')",
		"insert into accounts(name,type) values('私密账户','cash')",
		"insert into transactions(type,amount_cents,account_id,remark,occurred_on,created_at,updated_at) values('expense',123,1,'私密备注','2024-02-11','','')",
	} {
		if _, err = d.RW.Exec(stmt); err != nil {
			t.Fatal(err)
		}
	}
	_, err = d.RW.Exec("insert into providers(name,model,base_url,allow_private_ip,is_default,allow_data_upload) values('fake','mock',?,1,1,0)", upstream.URL)
	if err != nil {
		t.Fatal(err)
	}
	g := gin.New()
	Register(httpx.API{RouterGroup: g.Group("/api/v1"), DB: d, Scope: func(c *httpx.C) error { c.Now = time.Date(2024, 3, 31, 0, 0, 0, 0, time.UTC); return nil }})
	request := func(body string, status int) parsedIntent {
		t.Helper()
		w := httptest.NewRecorder()
		g.ServeHTTP(w, httptest.NewRequest("POST", "/api/v1/ai/insight-intent", strings.NewReader(body)))
		if w.Code != status {
			t.Fatalf("%d %s", w.Code, w.Body.String())
		}
		var out parsedIntent
		if err := json.Unmarshal(w.Body.Bytes(), &out); err != nil {
			t.Fatal(err)
		}
		return out
	}
	const online = `{"question":"上个月外卖花了多少钱","use_ai":true}`
	if got := request(online, 200); got.Source != "local" || got.Message == "" || calls.Load() != 0 {
		t.Fatal(got)
	}
	if _, err = d.RW.Exec("update providers set allow_data_upload=1"); err != nil {
		t.Fatal(err)
	}
	if got := request(`{"question":"上个月外卖花了多少钱"}`, 200); got.Source != "local" || calls.Load() != 0 {
		t.Fatal(got)
	}
	request(`{"question":"删除上月支出","use_ai":true}`, 400)
	request(`{"question":"查询收入","sql":"select 1"}`, 400)
	if got := request(online, 200); got.Source != "ai" || calls.Load() != 1 || got.Intent.StartOn != "2024-02-01" || got.Intent.Keyword != "外卖" {
		t.Fatal(got)
	}
	if got := request(online, 200); got.Source != "local" || calls.Load() != 2 || got.Message == "" {
		t.Fatal(got)
	}
	var n int
	if err = d.RO.QueryRow("select count(*) from transactions").Scan(&n); err != nil || n != 1 {
		t.Fatal(n, err)
	}
}

func TestInsightDateRangesAreExplicit(t *testing.T) {
	now := time.Date(2024, 3, 10, 0, 0, 0, 0, time.UTC)
	for _, tc := range []struct{ q, start, end string }{
		{"最近15天咖啡支出", "2024-02-25", "2024-03-10"},
		{"过去 90 天咖啡支出", "2023-12-12", "2024-03-10"},
		{"近七天咖啡支出", "2024-03-04", "2024-03-10"},
		{"近366天咖啡支出", "2023-03-11", "2024-03-10"},
		{"2024-2-9咖啡支出", "2024-02-09", "2024-02-09"},
	} {
		got, ok := localIntent(now, tc.q)
		if !ok || got.Keyword != "咖啡" || got.StartOn != tc.start || got.EndOn != tc.end {
			t.Errorf("%s => %#v valid=%v", tc.q, got, ok)
		}
	}
	for _, q := range []string{"明天支出", "下个月收入", "未来30天开支", "明年支出", "近0天消费", "过去367天支出", "2024-02-31支出", "2024年2月30号支出", "本月与近10天支出"} {
		if got, ok := localIntent(now, q); ok {
			t.Errorf("%s => %#v", q, got)
		}
		if _, ok := parseInsightResponse(now, q, `{"metric":"expense","period":"this_month","keyword":""}`); ok {
			t.Errorf("AI overrode invalid date in %q", q)
		}
	}
}

func TestInsightParsesThinkAndCodeFence(t *testing.T) {
	now := time.Date(2024, 3, 31, 0, 0, 0, 0, time.UTC)
	cases := []string{
		"<think>分析问题：上个月 外卖 支出\n{\"metric\":\"income\"}</think>\n```json\n{\"metric\":\"expense\",\"period\":\"last_month\",\"keyword\":\"外卖\"}\n```",
		"```json\n{\"metric\":\"expense\",\"period\":\"last_month\",\"keyword\":\"外卖\"}\n```",
		"<think>reasoning</think>{\"metric\":\"expense\",\"period\":\"last_month\",\"keyword\":\"外卖\"}",
	}
	for _, raw := range cases {
		got, ok := parseInsightResponse(now, "上个月外卖花了多少钱", raw)
		if !ok || got != (queryIntent{intentFields{"expense", "外卖"}, "2024-02-01", "2024-02-29"}) {
			t.Fatalf("raw=%q => got=%+v ok=%v", raw, got, ok)
		}
	}
	for _, bad := range []string{
		"```json\n{\"metric\":\"expense\",\"period\":\"today\",\"keyword\":\"\"}{}\n```",
		"<think>ok</think>{\"metric\":\"expense\",\"period\":\"today\",\"keyword\":\"\"}{}",
	} {
		if _, ok := parseInsightResponse(now, "今天支出", bad); ok {
			t.Fatalf("expected multi-object fenced/think response rejected: %q", bad)
		}
	}
}

func TestIsAIEnabledFailsClosedOnDBError(t *testing.T) {
	d, err := db.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	// Empty preferences row defaults to enabled (true).
	if ok, err := isAIEnabled(d.RO); err != nil || !ok {
		t.Fatalf("empty preferences: ok=%v err=%v", ok, err)
	}
	if _, err := d.RW.Exec(`insert into preferences(id,body) values(1,'{"ai_enabled":false}')`); err != nil {
		t.Fatal(err)
	}
	if ok, err := isAIEnabled(d.RO); err != nil || ok {
		t.Fatalf("disabled preferences: ok=%v err=%v", ok, err)
	}
	// Closed DB must return an error rather than failing open.
	_ = d.Close()
	if ok, err := isAIEnabled(d.RO); err == nil || ok {
		t.Fatalf("closed db should fail closed: ok=%v err=%v", ok, err)
	}
}
