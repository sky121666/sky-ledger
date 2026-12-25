package ai

import (
	"strings"
	"testing"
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
