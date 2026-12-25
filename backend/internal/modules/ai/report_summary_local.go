package ai

import (
	"encoding/json"
	"fmt"
	"strings"
	"unicode/utf8"
)

func formatCentsYuan(cents int64) string {
	neg := cents < 0
	if neg {
		cents = -cents
	}
	whole := cents / 100
	frac := cents % 100
	s := fmt.Sprintf("¥%d.%02d", whole, frac)
	if neg {
		return "-" + s
	}
	return s
}

func formatBpsPercent(bps int64) string {
	neg := bps < 0
	if neg {
		bps = -bps
	}
	tenths := (bps + 5) / 10
	s := fmt.Sprintf("%d.%d%%", tenths/10, tenths%10)
	if neg {
		return "-" + s
	}
	return s
}

func changePercentText(current, previous int64) string {
	if previous <= 0 {
		return ""
	}
	diff := current - previous
	bps := (diff * 10000) / previous
	if bps == 0 {
		return "持平"
	}
	if bps > 0 {
		return "上升 " + formatBpsPercent(bps)
	}
	return "下降 " + formatBpsPercent(-bps)
}

func buildReportSummaryPrompt(s reportStats) string {
	topCats := make([]map[string]string, 0, len(s.TopCategories))
	for _, c := range s.TopCategories {
		topCats = append(topCats, map[string]string{
			"name":    c.Name,
			"amount":  formatCentsYuan(c.AmountCents),
			"percent": formatBpsPercent(c.PercentBps),
		})
	}
	payload := map[string]any{
		"scope":          s.Scope,
		"period":         s.Period,
		"income":         formatCentsYuan(s.IncomeCents),
		"expense":        formatCentsYuan(s.ExpenseCents),
		"balance":        formatCentsYuan(s.BalanceCents),
		"tx_count":       s.TxCount,
		"refund_count":   s.RefundCount,
		"top_categories": topCats,
	}
	if s.IncomeCents > 0 {
		payload["savings_rate"] = formatBpsPercent((s.BalanceCents * 10000) / s.IncomeCents)
	}
	if s.PrevHasData {
		payload["previous_expense"] = formatCentsYuan(s.PrevExpenseCents)
		if pct := changePercentText(s.ExpenseCents, s.PrevExpenseCents); pct != "" {
			payload["expense_vs_previous"] = pct
		}
	}
	if s.LastYearHasData {
		payload["last_year_expense"] = formatCentsYuan(s.LastYearExpenseCents)
		if pct := changePercentText(s.ExpenseCents, s.LastYearExpenseCents); pct != "" {
			payload["expense_vs_last_year"] = pct
		}
	}
	if s.BudgetLimitCents > 0 {
		payload["budget_limit"] = formatCentsYuan(s.BudgetLimitCents)
		payload["budget_usage"] = formatBpsPercent((s.ExpenseCents * 10000) / s.BudgetLimitCents)
		payload["over_budget_categories"] = s.OverBudgetCats
	}
	if s.PeakMonth != "" {
		payload["peak_expense_month"] = s.PeakMonth
		payload["peak_month_expense"] = formatCentsYuan(s.PeakMonthExpense)
	}
	raw, _ := json.Marshal(payload)
	return `你是专业且克制的个人财务分析助手。请仅根据下方脱敏汇总数据，输出一段纯 JSON 简评，禁止输出任何额外说明或 Markdown。
严格约束：只能引用下方提供的精确数字与百分比，严禁自行估算、编造或重新计算任何金额。
JSON 格式：{"headline":"一句 35 字以内的核心结论","highlights":["关键发现1","关键发现2","关键发现3"],"suggestions":["可执行建议1","可执行建议2"]}。
汇总数据：` + string(raw)
}

func buildLocalReportSummary(s reportStats) ReportSummaryResponse {
	label := "本月"
	prevLabel := "环比上月"
	if s.Scope == "year" {
		label = s.Period + " 年"
		prevLabel = "同比上年"
	}
	if s.TxCount == 0 && s.RefundCount == 0 {
		return ReportSummaryResponse{
			Source:      "local",
			Scope:       s.Scope,
			Period:      s.Period,
			Headline:    label + "暂无可统计的收支记录",
			Highlights:  []string{"当前周期尚未录入计入统计的收入或支出流水"},
			Suggestions: []string{"可通过快速记账或导入账单补齐该周期记录后再查看简评"},
		}
	}

	var headline string
	if s.BalanceCents >= 0 {
		headline = fmt.Sprintf("%s净结余 %s", label, formatCentsYuan(s.BalanceCents))
	} else {
		headline = fmt.Sprintf("%s收支赤字 %s", label, formatCentsYuan(-s.BalanceCents))
	}
	if s.PrevHasData {
		if pct := changePercentText(s.ExpenseCents, s.PrevExpenseCents); pct != "" {
			headline += fmt.Sprintf("，支出%s%s", prevLabel, pct)
		}
	}

	highlights := make([]string, 0, 4)
	summaryLine := fmt.Sprintf("总收入 %s，净支出 %s，共 %d 笔收支", formatCentsYuan(s.IncomeCents), formatCentsYuan(s.ExpenseCents), s.TxCount)
	if s.IncomeCents > 0 {
		summaryLine += "，储蓄率 " + formatBpsPercent((s.BalanceCents*10000)/s.IncomeCents)
	}
	highlights = append(highlights, summaryLine)

	if len(s.TopCategories) > 0 {
		parts := make([]string, 0, 3)
		for i, c := range s.TopCategories {
			if i >= 3 {
				break
			}
			parts = append(parts, fmt.Sprintf("%s %s（%s）", c.Name, formatCentsYuan(c.AmountCents), formatBpsPercent(c.PercentBps)))
		}
		highlights = append(highlights, "主要支出分类："+strings.Join(parts, "、"))
	}

	if s.BudgetLimitCents > 0 {
		usage := formatBpsPercent((s.ExpenseCents * 10000) / s.BudgetLimitCents)
		if s.ExpenseCents > s.BudgetLimitCents {
			highlights = append(highlights, fmt.Sprintf("总预算 %s 已使用 %s，超出 %s", formatCentsYuan(s.BudgetLimitCents), usage, formatCentsYuan(s.ExpenseCents-s.BudgetLimitCents)))
		} else {
			highlights = append(highlights, fmt.Sprintf("总预算 %s 已使用 %s，剩余 %s", formatCentsYuan(s.BudgetLimitCents), usage, formatCentsYuan(s.BudgetLimitCents-max(0, s.ExpenseCents))))
		}
	} else if s.PeakMonth != "" {
		highlights = append(highlights, fmt.Sprintf("年度支出峰值出现在 %s（%s）", s.PeakMonth, formatCentsYuan(s.PeakMonthExpense)))
	}

	suggestions := make([]string, 0, 3)
	if s.BudgetLimitCents > 0 && s.ExpenseCents > s.BudgetLimitCents {
		suggestions = append(suggestions, fmt.Sprintf("%s总支出已超预算，建议优先控制非刚性消费并复盘大额账单", label))
	}
	if s.OverBudgetCats > 0 {
		suggestions = append(suggestions, fmt.Sprintf("有 %d 个支出分类超出单项预算，建议针对性核对相关明细", s.OverBudgetCats))
	}
	if s.BalanceCents < 0 {
		suggestions = append(suggestions, "当前周期支出高于收入，建议梳理高频开销并设立月度总预算")
	} else if len(s.TopCategories) > 0 && s.TopCategories[0].PercentBps >= 4500 {
		suggestions = append(suggestions, fmt.Sprintf("「%s」占总支出 %s，集中度较高，可关注是否有可优化空间", s.TopCategories[0].Name, formatBpsPercent(s.TopCategories[0].PercentBps)))
	}
	if len(suggestions) == 0 {
		suggestions = append(suggestions, fmt.Sprintf("%s收支结构整体平稳，建议保持当前记账与结余节奏", label))
	}

	return ReportSummaryResponse{
		Source:      "local",
		Scope:       s.Scope,
		Period:      s.Period,
		Headline:    headline,
		Highlights:  highlights,
		Suggestions: suggestions,
	}
}

func parseAIReportSummary(raw string, stats reportStats) (ReportSummaryResponse, bool) {
	var parsed struct {
		Headline    string   `json:"headline"`
		Highlights  []string `json:"highlights"`
		Suggestions []string `json:"suggestions"`
	}
	if json.Unmarshal([]byte(cleanJSONResponse(raw)), &parsed) != nil {
		return ReportSummaryResponse{}, false
	}
	headline := trimRuneLimit(parsed.Headline, 120)
	highlights := cleanSummaryLines(parsed.Highlights, 4, 140)
	suggestions := cleanSummaryLines(parsed.Suggestions, 3, 140)
	if headline == "" || len(highlights) == 0 || len(suggestions) == 0 {
		return ReportSummaryResponse{}, false
	}
	return ReportSummaryResponse{
		Source:      "ai",
		Scope:       stats.Scope,
		Period:      stats.Period,
		Headline:    headline,
		Highlights:  highlights,
		Suggestions: suggestions,
	}, true
}

func trimRuneLimit(s string, max int) string {
	s = strings.TrimSpace(s)
	if utf8.RuneCountInString(s) <= max {
		return s
	}
	runes := []rune(s)
	return strings.TrimSpace(string(runes[:max]))
}

func cleanSummaryLines(lines []string, maxCount, maxRunes int) []string {
	out := make([]string, 0, len(lines))
	for _, line := range lines {
		clean := trimRuneLimit(line, maxRunes)
		if clean == "" {
			continue
		}
		out = append(out, clean)
		if len(out) >= maxCount {
			break
		}
	}
	return out
}
