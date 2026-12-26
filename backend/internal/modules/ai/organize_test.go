package ai

import "testing"

func TestParseInventoryVisionDraft(t *testing.T) {
	raw := "```json\n{\"name\":\"布洛芬缓释胶囊\",\"category\":\"常备药\",\"unit\":\"\",\"quantity\":0,\"is_medicine\":true,\"expires_on\":\"2027-08-31\",\"note\":\"24粒/盒 退烧止痛\"}\n```"
	d, ok := parseInventoryVisionDraft(raw)
	if !ok {
		t.Fatalf("expected valid draft")
	}
	if d.Name != "布洛芬缓释胶囊" || d.Unit != "盒" || d.Quantity != 1 || !d.IsMedicine || d.ExpiresOn != "2027-08-31" {
		t.Fatalf("unexpected draft: %+v", d)
	}

	badDate := `{"name":"维达抽纸","category":"日用","unit":"包","quantity":3,"is_medicine":false,"expires_on":"not-a-date","note":""}`
	d2, ok := parseInventoryVisionDraft(badDate)
	if !ok || d2.ExpiresOn != "" || d2.Quantity != 3 {
		t.Fatalf("expected invalid date stripped, got %+v ok=%v", d2, ok)
	}

	if _, ok := parseInventoryVisionDraft(`{"name":""}`); ok {
		t.Fatalf("expected empty name rejected")
	}
}

func TestBuildLocalBudgetPlanAndParseAI(t *testing.T) {
	stats := budgetPlanStats{
		Month:                 "2026-12",
		Strategy:              "strict",
		MonthsAnalyzed:        3,
		AvgIncomeCents:        2000000,
		AvgExpenseCents:       800000,
		ActiveSubMonthlyCents: 12000,
		Categories: []budgetCatStat{
			{ID: 1, Name: "餐饮", Icon: "utensils", AvgSpentCents: 220000},
			{ID: 2, Name: "交通", Icon: "car", AvgSpentCents: 45000},
		},
	}
	local := buildLocalBudgetPlan(stats)
	if local.Source != "local" || local.MonthlyLimitCents <= 0 || len(local.Categories) != 2 {
		t.Fatalf("unexpected local plan: %+v", local)
	}
	if local.Categories[0].LimitCents >= stats.Categories[0].AvgSpentCents {
		t.Fatalf("strict plan should tighten category limit: %+v", local.Categories[0])
	}

	aiRaw := `{"monthly_limit_cents":700000,"summary":"紧缩非必要消费","categories":[{"category_id":1,"limit_cents":190000,"reason":"减少外卖"},{"category_id":999,"limit_cents":50000,"reason":"不存在的分类"}]}`
	aiRes, ok := parseAIBudgetPlan(aiRaw, stats)
	if !ok {
		t.Fatalf("expected valid AI plan")
	}
	if aiRes.Source != "ai" || len(aiRes.Categories) != 1 || aiRes.Categories[0].CategoryName != "餐饮" {
		t.Fatalf("expected whitelist filtering, got %+v", aiRes)
	}

	if got := scaleByBps(1234, 8800); got != 1086 {
		t.Fatalf("scaleByBps(1234, 8800) = %d, want 1086", got)
	}
	if got := roundNiceCents(1500); got != 2000 {
		t.Fatalf("roundNiceCents(1500) = %d, want 2000", got)
	}
	if got := roundNiceCents(52500); got != 55000 {
		t.Fatalf("roundNiceCents(52500) = %d, want 55000", got)
	}
	if got := roundYuan(1250); got != 13 {
		t.Fatalf("roundYuan(1250) = %d, want 13", got)
	}
}
