package ai

import (
	"cmp"
	"slices"
	"strings"
	"time"

	"sky-ledger/internal/platform/allocation"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

const budgetPlanTimeout = 25 * time.Second

type budgetPlanRequest struct {
	Month    string `json:"month"`
	Strategy string `json:"strategy"`
}

type BudgetPlanCategory struct {
	CategoryID    int64  `json:"category_id"`
	CategoryName  string `json:"category_name"`
	CategoryIcon  string `json:"category_icon"`
	AvgSpentCents int64  `json:"avg_spent_cents"`
	LimitCents    int64  `json:"limit_cents"`
	Reason        string `json:"reason"`
}

type BudgetPlanResponse struct {
	Source            string               `json:"source"`
	Month             string               `json:"month"`
	Strategy          string               `json:"strategy"`
	MonthlyLimitCents int64                `json:"monthly_limit_cents"`
	Summary           string               `json:"summary"`
	MonthsAnalyzed    int                  `json:"months_analyzed"`
	Categories        []BudgetPlanCategory `json:"categories"`
	Message           string               `json:"message,omitempty"`
}

type budgetPlanStats struct {
	Month                 string
	Strategy              string
	MonthsAnalyzed        int
	AvgIncomeCents        int64
	AvgExpenseCents       int64
	ActiveSubMonthlyCents int64
	SavingsRemainingCents int64
	Categories            []budgetCatStat
}

type budgetCatStat struct {
	ID            int64
	Name          string
	Icon          string
	AvgSpentCents int64
}

func suggestBudgetPlan(c *httpx.C) (any, error) {
	enabled, err := isAIEnabled(c.Q)
	if err != nil {
		return nil, err
	}
	if !enabled {
		return nil, errs.Forbidden("AI 功能已在设置中关闭")
	}
	req, err := httpx.Bind[budgetPlanRequest](c)
	if err != nil {
		return nil, err
	}
	month := strings.TrimSpace(req.Month)
	if month == "" {
		month = c.Today()[:7]
	}
	first, err := httpx.Date(month, "2006-01")
	if err != nil || month[:4] == "0000" {
		return nil, errs.BadRequest("月份格式无效")
	}
	strategy := normalizeBudgetStrategy(req.Strategy)
	stats, err := loadBudgetPlanStats(c, first, month, strategy)
	if err != nil {
		return nil, err
	}
	localRes := buildLocalBudgetPlan(stats)
	if len(stats.Categories) == 0 && stats.AvgExpenseCents == 0 {
		localRes.Message = "近期暂无历史支出记录，已按基础模板估算，可手动调整"
		return localRes, nil
	}
	rows, err := db.Select[Provider](c.Q, "select * from providers where is_default=1 order by id limit 1")
	if err != nil || len(rows) == 0 {
		localRes.Message = "未配置默认 AI 服务，已按近月支出在本地测算建议预算"
		return localRes, nil
	}
	r := rows[0]
	if !r.AllowDataUpload || decryptProvider(c.Q, &r) != nil {
		localRes.Message = "未开启 AI 数据上传授权，已按近月支出在本地测算建议预算"
		return localRes, nil
	}
	raw, _, ok := callWithTimeout(c, r, quick{}, buildBudgetPlanPrompt(stats), budgetPlanTimeout)
	if !ok {
		localRes.Message = "远程 AI 暂不可用，已自动回退本地预算测算"
		return localRes, nil
	}
	aiRes, ok := parseAIBudgetPlan(raw, stats)
	if !ok {
		localRes.Message = "AI 返回格式不完整，已自动回退本地预算测算"
		return localRes, nil
	}
	return aiRes, nil
}

func normalizeBudgetStrategy(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "strict":
		return "strict"
	case "relaxed":
		return "relaxed"
	default:
		return "balanced"
	}
}

func loadBudgetPlanStats(c *httpx.C, first time.Time, month, strategy string) (budgetPlanStats, error) {
	catRows, err := db.Select[struct {
		ID   int64  `db:"id"`
		Name string `db:"name"`
		Icon string `db:"icon"`
	}](c.Q, "select id,name,icon from categories where type='expense' order by sort_order,id")
	if err != nil {
		return budgetPlanStats{}, err
	}
	catInfo := make(map[int64]struct{ Name, Icon string }, len(catRows))
	for _, row := range catRows {
		catInfo[row.ID] = struct{ Name, Icon string }{Name: row.Name, Icon: row.Icon}
	}

	catTotals := map[int64]int64{}
	var incomeTotal, expenseTotal int64
	activeMonths := 0

	collectMonth := func(m time.Time) error {
		start, end := comparableMonthRange(m, 0)
		flow, fErr := db.One[reportFlowRow](c.Q, reportFlowSQL, start, end)
		if fErr != nil {
			return fErr
		}
		if flow.ExpenseCents <= 0 && flow.IncomeCents <= 0 {
			return nil
		}
		activeMonths++
		incomeTotal += flow.IncomeCents
		expenseTotal += flow.ExpenseCents
		entries, cErr := allocation.SummarizeCategories(c.Q, start, end)
		if cErr != nil {
			return cErr
		}
		for _, e := range entries {
			if e.Type == "expense" && e.CategoryID != nil && e.AmountCents > 0 {
				catTotals[*e.CategoryID] += e.AmountCents
			}
		}
		return nil
	}

	for offset := 1; offset <= 3; offset++ {
		if err = collectMonth(first.AddDate(0, -offset, 0)); err != nil {
			return budgetPlanStats{}, err
		}
	}
	if activeMonths == 0 {
		if err = collectMonth(first); err != nil {
			return budgetPlanStats{}, err
		}
	}

	div := int64(max(1, activeMonths))
	cats := make([]budgetCatStat, 0, len(catTotals))
	for id, total := range catTotals {
		info, ok := catInfo[id]
		if !ok {
			continue
		}
		avg := total / div
		if avg > 0 {
			cats = append(cats, budgetCatStat{ID: id, Name: info.Name, Icon: info.Icon, AvgSpentCents: avg})
		}
	}
	slices.SortStableFunc(cats, func(a, b budgetCatStat) int {
		return cmp.Or(cmp.Compare(b.AvgSpentCents, a.AvgSpentCents), cmp.Compare(a.ID, b.ID))
	})
	if len(cats) > 8 {
		cats = cats[:8]
	}

	return budgetPlanStats{
		Month:                 month,
		Strategy:              strategy,
		MonthsAnalyzed:        activeMonths,
		AvgIncomeCents:        incomeTotal / div,
		AvgExpenseCents:       expenseTotal / div,
		ActiveSubMonthlyCents: loadActiveSubscriptionsMonthly(c.Q),
		SavingsRemainingCents: loadOpenSavingsRemaining(c.Q),
		Categories:            cats,
	}, nil
}

func loadActiveSubscriptionsMonthly(q db.Query) int64 {
	rows, err := db.Select[struct {
		AmountCents int64  `db:"amount_cents"`
		Frequency   string `db:"frequency"`
	}](q, "select amount_cents,frequency from subscriptions where status='active'")
	if err != nil {
		return 0
	}
	var total int64
	for _, r := range rows {
		switch r.Frequency {
		case "weekly":
			total += r.AmountCents * 4
		case "yearly":
			total += r.AmountCents / 12
		default:
			total += r.AmountCents
		}
	}
	return total
}

func loadOpenSavingsRemaining(q db.Query) int64 {
	rows, err := db.Select[struct {
		TargetCents int64 `db:"target_cents"`
		SavedCents  int64 `db:"saved_cents"`
	}](q, `select g.target_cents, coalesce(sum(case when e.revoked=0 then e.amount_cents else 0 end),0) saved_cents
		from savings_goals g left join savings_entries e on e.goal_id=g.id group by g.id, g.target_cents`)
	if err != nil {
		return 0
	}
	var rem int64
	for _, r := range rows {
		if r.TargetCents > r.SavedCents {
			rem += r.TargetCents - r.SavedCents
		}
	}
	return rem
}
