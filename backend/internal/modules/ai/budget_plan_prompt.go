package ai

import (
	"encoding/json"
	"fmt"
	"math"
	"strings"
	"unicode"
)

func roundNiceCents(cents int64) int64 {
	if cents <= 0 {
		return 0
	}
	step := int64(1000)
	if cents >= 50000 {
		step = 5000
	} else if cents >= 10000 {
		step = 2000
	}
	rounded := int64(math.Round(float64(cents)/float64(step))) * step
	if rounded < 1000 {
		return 1000
	}
	return rounded
}

func buildLocalBudgetPlan(s budgetPlanStats) BudgetPlanResponse {
	mult, label, reason := 0.96, "平衡策略", "按近月均值微调"
	switch s.Strategy {
	case "strict":
		mult, label, reason = 0.88, "省钱策略", "压缩弹性开支 12%"
	case "relaxed":
		mult, label, reason = 1.08, "宽松策略", "预留 8% 波动缓冲"
	}
	cats := make([]BudgetPlanCategory, 0, len(s.Categories))
	var sumCats int64
	for _, c := range s.Categories {
		limit := roundNiceCents(int64(math.Round(float64(c.AvgSpentCents) * mult)))
		sumCats += limit
		cats = append(cats, BudgetPlanCategory{
			CategoryID:    c.ID,
			CategoryName:  c.Name,
			CategoryIcon:  c.Icon,
			AvgSpentCents: c.AvgSpentCents,
			LimitCents:    limit,
			Reason:        reason,
		})
	}
	baseTotal := int64(math.Round(float64(s.AvgExpenseCents) * mult))
	monthly := roundNiceCents(max(baseTotal, sumCats, s.ActiveSubMonthlyCents))
	if monthly == 0 {
		monthly = 300000
	}
	summary := fmt.Sprintf("基于近 %d 个月均值与%s测算，建议月总预算 ¥%.0f", max(1, s.MonthsAnalyzed), label, float64(monthly)/100)
	if s.ActiveSubMonthlyCents > 0 {
		summary += fmt.Sprintf("（含固定订阅约 ¥%.0f）", float64(s.ActiveSubMonthlyCents)/100)
	}
	return BudgetPlanResponse{
		Source:            "local",
		Month:             s.Month,
		Strategy:          s.Strategy,
		MonthlyLimitCents: monthly,
		Summary:           summary,
		MonthsAnalyzed:    s.MonthsAnalyzed,
		Categories:        cats,
	}
}

func buildBudgetPlanPrompt(s budgetPlanStats) string {
	type catItem struct {
		ID      int64  `json:"category_id"`
		Name    string `json:"name"`
		AvgCent int64  `json:"avg_spent_cents"`
	}
	items := make([]catItem, 0, len(s.Categories))
	for _, c := range s.Categories {
		items = append(items, catItem{ID: c.ID, Name: c.Name, AvgCent: c.AvgSpentCents})
	}
	payload, _ := json.Marshal(map[string]any{
		"month":                    s.Month,
		"strategy":                 s.Strategy,
		"months_analyzed":          s.MonthsAnalyzed,
		"avg_income_cents":         s.AvgIncomeCents,
		"avg_expense_cents":        s.AvgExpenseCents,
		"active_sub_monthly_cents": s.ActiveSubMonthlyCents,
		"savings_remaining_cents":  s.SavingsRemainingCents,
		"categories":               items,
	})
	return "你是专业个人财务规划师。根据以下脱敏月均统计数据（所有金额单位为分），为目标月份制定克制、可落地的预算方案。\n" +
		"strategy 说明：strict=省钱优先（压缩非必要弹性消费，保证刚性支出）；balanced=平衡稳健；relaxed=宽松留余量。\n" +
		"只输出一个 JSON 对象，不要包含 Markdown 或多余说明：\n" +
		"{\"monthly_limit_cents\":整数分,\"summary\":\"不超过45字中文总评\",\"categories\":[{\"category_id\":输入中的原ID,\"limit_cents\":整数分,\"reason\":\"不超过16字中文简短理由\"}]}\n" +
		"要求：仅使用输入中存在的 category_id；金额尽量取整十/整百元（分）；总预算应不低于固定订阅且覆盖主要分类。\n数据：" + string(payload)
}

func parseAIBudgetPlan(raw string, s budgetPlanStats) (BudgetPlanResponse, bool) {
	var parsed struct {
		MonthlyLimitCents int64  `json:"monthly_limit_cents"`
		Summary           string `json:"summary"`
		Categories        []struct {
			CategoryID int64  `json:"category_id"`
			LimitCents int64  `json:"limit_cents"`
			Reason     string `json:"reason"`
		} `json:"categories"`
	}
	const maxCents = 1<<53 - 1
	if len(raw) > 32<<10 || json.Unmarshal([]byte(cleanJSONResponse(raw)), &parsed) != nil {
		return BudgetPlanResponse{}, false
	}
	if parsed.MonthlyLimitCents <= 0 || parsed.MonthlyLimitCents > maxCents {
		return BudgetPlanResponse{}, false
	}
	byID := make(map[int64]budgetCatStat, len(s.Categories))
	for _, c := range s.Categories {
		byID[c.ID] = c
	}
	seen := map[int64]bool{}
	cats := make([]BudgetPlanCategory, 0, len(parsed.Categories))
	for _, item := range parsed.Categories {
		stat, ok := byID[item.CategoryID]
		if !ok || seen[item.CategoryID] || item.LimitCents <= 0 || item.LimitCents > maxCents {
			continue
		}
		seen[item.CategoryID] = true
		reason := trimRunes(strings.TrimSpace(item.Reason), 24)
		if strings.IndexFunc(reason, unicode.IsControl) >= 0 {
			reason = ""
		}
		cats = append(cats, BudgetPlanCategory{
			CategoryID:    stat.ID,
			CategoryName:  stat.Name,
			CategoryIcon:  stat.Icon,
			AvgSpentCents: stat.AvgSpentCents,
			LimitCents:    item.LimitCents,
			Reason:        reason,
		})
	}
	if len(s.Categories) > 0 && len(cats) == 0 {
		return BudgetPlanResponse{}, false
	}
	summary := trimRunes(strings.TrimSpace(parsed.Summary), 60)
	if summary == "" || strings.IndexFunc(summary, unicode.IsControl) >= 0 {
		summary = fmt.Sprintf("已按近 %d 个月支出结构定制 %s 预算方案", max(1, s.MonthsAnalyzed), s.Month)
	}
	return BudgetPlanResponse{
		Source:            "ai",
		Month:             s.Month,
		Strategy:          s.Strategy,
		MonthlyLimitCents: parsed.MonthlyLimitCents,
		Summary:           summary,
		MonthsAnalyzed:    s.MonthsAnalyzed,
		Categories:        cats,
	}, true
}
