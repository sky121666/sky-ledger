package ai

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/httpx"
)

func TestRuleSuggestPrivacyAndLocalFallback(t *testing.T) {
	txs := []ruleTxRow{
		{ID: 1, Type: "expense", Remark: "顺丰速运 · 寄件 订单号SF123456789 尾号8888", CategoryID: nil},
		{ID: 2, Type: "expense", Remark: "顺丰速运 · 寄件 尾号8888", CategoryID: nil},
		{ID: 3, Type: "expense", Remark: "瑞幸咖啡 · 拿铁 test@example.com", CategoryID: nil},
		{ID: 4, Type: "expense", Remark: "星巴克 · 美式", CategoryID: nil},
	}
	existing := []existingRuleRow{
		{Field: "merchant", Mode: "contains", Pattern: "星巴克", Type: "expense", Enabled: true},
	}
	clusters := buildRuleClusters(txs, existing)
	if len(clusters) != 2 {
		t.Fatalf("expected 2 uncovered clusters, got %d: %+v", len(clusters), clusters)
	}
	for _, cl := range clusters {
		if strings.Contains(cl.Pattern, "SF123456789") || strings.Contains(cl.Pattern, "8888") || strings.Contains(cl.Pattern, "test@example.com") {
			t.Fatalf("cluster leaked private data: %+v", cl)
		}
	}

	cats := []catOption{
		{ID: 1, Name: "餐饮", Type: "expense"},
		{ID: 8, Name: "饮品", Type: "expense"},
		{ID: 3, Name: "购物", Type: "expense"},
	}
	withNew := suggestRulesLocally(clusters, cats, true)
	if len(withNew) != 2 {
		t.Fatalf("expected 2 local proposals, got %d: %+v", len(withNew), withNew)
	}
	if withNew[0].NewCategory == nil || withNew[0].NewCategory.Name != "快递物流" || withNew[0].NewCategory.Icon != "package" {
		t.Fatalf("expected new 快递物流 category, got %+v", withNew[0])
	}
	if withNew[1].CategoryID != 8 || withNew[1].NewCategory != nil {
		t.Fatalf("expected existing 饮品 category, got %+v", withNew[1])
	}

	noNew := suggestRulesLocally(clusters, cats, false)
	if len(noNew) != 2 || noNew[0].NewCategory != nil || noNew[0].CategoryID != 3 {
		t.Fatalf("expected fallback to 购物 without creating new category, got %+v", noNew)
	}

	// Store suffix normalization should merge branch variants into one clean pattern.
	branchTxs := []ruleTxRow{
		{ID: 11, Type: "expense", Remark: "瑞幸咖啡(中关村店) · 拿铁", CategoryID: nil},
		{ID: 12, Type: "expense", Remark: "瑞幸咖啡（国贸店） · 美式", CategoryID: nil},
	}
	branchClusters := buildRuleClusters(branchTxs, nil)
	if len(branchClusters) != 1 || branchClusters[0].Pattern != "瑞幸咖啡" || branchClusters[0].TotalCount != 2 {
		t.Fatalf("expected merged branch cluster 瑞幸咖啡(2), got %+v", branchClusters)
	}

	// Unseparated remark appearing before a "merchant · desc" row must still upgrade field to merchant.
	mixedTxs := []ruleTxRow{
		{ID: 21, Type: "expense", Remark: "瑞幸咖啡", CategoryID: nil},
		{ID: 22, Type: "expense", Remark: "瑞幸咖啡(国贸店) · 拿铁", CategoryID: nil},
	}
	mixedClusters := buildRuleClusters(mixedTxs, nil)
	if len(mixedClusters) != 1 || mixedClusters[0].Field != "merchant" {
		t.Fatalf("expected merchant field after mixed merge, got %+v", mixedClusters)
	}
	hydrated := hydrateProposalStats(suggestRulesLocally(mixedClusters, cats, false), mixedTxs)
	if len(hydrated) != 1 || hydrated[0].MatchedUncategorizedCount != 2 {
		t.Fatalf("expected both mixed rows matched, got %+v", hydrated)
	}

	// Short "t3" substring must not falsely trigger 交通, while "T3出行" must match.
	t3Cats := []catOption{{ID: 1, Name: "交通", Type: "expense"}}
	t3Clusters := []ruleCluster{
		{Pattern: "GPT3服务", Type: "expense", Field: "description", UncategorizedCount: 1, TotalCount: 1},
		{Pattern: "T3出行", Type: "expense", Field: "merchant", UncategorizedCount: 1, TotalCount: 1},
	}
	t3Proposals := suggestRulesLocally(t3Clusters, t3Cats, false)
	if len(t3Proposals) != 1 || t3Proposals[0].Pattern != "T3出行" {
		t.Fatalf("expected only T3出行 matched, got %+v", t3Proposals)
	}
}

func TestAnalyzeRulesPrioritizesOldUncategorized(t *testing.T) {
	d, err := db.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer d.Close()
	if _, err = d.RW.Exec("insert into accounts(name,type) values('招行','bank')"); err != nil {
		t.Fatal(err)
	}
	if _, err = d.RW.Exec("insert into categories(name,type) values('购物','expense')"); err != nil {
		t.Fatal(err)
	}
	// Insert 1 older uncategorized transaction before 320 newer categorized transactions.
	if _, err = d.RW.Exec("insert into transactions(type,amount_cents,account_id,category_id,remark,occurred_on,created_at,updated_at) values('expense',1800,1,null,'顺丰速运 · 寄件','2026-01-01','','')"); err != nil {
		t.Fatal(err)
	}
	tx, err := d.RW.Begin()
	if err != nil {
		t.Fatal(err)
	}
	stmt, err := tx.Prepare("insert into transactions(type,amount_cents,account_id,category_id,remark,occurred_on,created_at,updated_at) values('expense',100,1,1,'已分类流水','2026-12-01','','')")
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 320; i++ {
		if _, err = stmt.Exec(); err != nil {
			t.Fatal(err)
		}
	}
	stmt.Close()
	if err = tx.Commit(); err != nil {
		t.Fatal(err)
	}

	g := gin.New()
	Register(httpx.API{RouterGroup: g.Group("/api/v1"), DB: d, Scope: func(c *httpx.C) error {
		c.Now = time.Date(2026, 12, 25, 0, 0, 0, 0, time.UTC)
		return nil
	}})
	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/v1/ai/analyze-rules", strings.NewReader(`{"use_ai":false,"allow_create_category":true}`))
	g.ServeHTTP(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", w.Code, w.Body.String())
	}
	var out struct {
		UncategorizedCount int            `json:"uncategorized_count"`
		Proposals          []ruleProposal `json:"proposals"`
	}
	if err = json.Unmarshal(w.Body.Bytes(), &out); err != nil {
		t.Fatal(err)
	}
	if out.UncategorizedCount != 1 {
		t.Fatalf("expected uncategorized_count=1, got %d", out.UncategorizedCount)
	}
	found := false
	for _, p := range out.Proposals {
		if p.Pattern == "顺丰速运" {
			found = true
		}
	}
	if !found {
		t.Fatalf("expected proposal 顺丰速运, got %+v", out.Proposals)
	}
}

func TestParseAIRuleProposalsValidation(t *testing.T) {
	cats := []catOption{{ID: 1, Name: "餐饮", Type: "expense"}, {ID: 3, Name: "购物", Type: "expense"}}
	existing := []existingRuleRow{{Field: "merchant", Mode: "contains", Pattern: "麦当劳", Type: "expense", Enabled: true}}
	raw := "```json\n" + `[
		{"pattern":"麦当劳","field":"merchant","mode":"contains","type":"expense","category_id":1,"confidence":0.9,"reason":"dup"},
		{"pattern":"宠物之家","field":"merchant","mode":"contains","type":"expense","category_id":0,"new_category_name":"宠物","new_category_icon":"paw-print","confidence":0.88,"reason":"猫粮"},
		{"pattern":"怪图标店","field":"merchant","mode":"contains","type":"expense","category_id":0,"new_category_name":"杂项","new_category_icon":"../../evil","confidence":0.7,"reason":"测试"},
		{"pattern":"重名测试","field":"merchant","mode":"contains","type":"expense","category_id":0,"new_category_name":"餐饮","new_category_icon":"tag","confidence":0.7,"reason":"重名复用"},
		{"pattern":"非法类型","field":"merchant","mode":"contains","type":"transfer","category_id":1,"confidence":0.9,"reason":"bad"}
	]` + "\n```"
	got := parseAIRuleProposals(raw, cats, existing, true)
	if len(got) != 3 {
		t.Fatalf("expected 3 sanitized proposals, got %d: %+v", len(got), got)
	}
	if got[0].NewCategory == nil || got[0].NewCategory.Name != "宠物" || got[0].NewCategory.Icon != "paw-print" {
		t.Fatalf("unexpected first proposal: %+v", got[0])
	}
	if got[1].NewCategory == nil || got[1].NewCategory.Icon != "tag" {
		t.Fatalf("expected invalid icon sanitized to tag: %+v", got[1])
	}
	if got[2].NewCategory != nil || got[2].CategoryID != 1 {
		t.Fatalf("expected duplicate category name reused: %+v", got[2])
	}
}
