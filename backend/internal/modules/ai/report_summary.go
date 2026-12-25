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

const reportSummaryTimeout = 25 * time.Second

type reportSummaryRequest struct {
	Scope string `json:"scope"`
	Month string `json:"month"`
	Year  string `json:"year"`
}

type ReportSummaryResponse struct {
	Source      string   `json:"source"`
	Scope       string   `json:"scope"`
	Period      string   `json:"period"`
	Headline    string   `json:"headline"`
	Highlights  []string `json:"highlights"`
	Suggestions []string `json:"suggestions"`
	Message     string   `json:"message,omitempty"`
}

type reportFlowRow struct {
	TxCount      int64 `db:"tx_count"`
	RefundCount  int64 `db:"refund_count"`
	IncomeCents  int64 `db:"income_cents"`
	ExpenseCents int64 `db:"expense_cents"`
}

type reportTopCategory struct {
	Name        string
	AmountCents int64
	PercentBps  int64
}

type reportStats struct {
	Scope                string
	Period               string
	IncomeCents          int64
	ExpenseCents         int64
	BalanceCents         int64
	TxCount              int64
	RefundCount          int64
	PrevIncomeCents      int64
	PrevExpenseCents     int64
	PrevHasData          bool
	LastYearExpenseCents int64
	LastYearHasData      bool
	BudgetLimitCents     int64
	OverBudgetCats       int
	TopCategories        []reportTopCategory
	PeakMonth            string
	PeakMonthExpense     int64
}

const reportFlowSQL = `select
	count(*) filter(where refund_of_id is null) tx_count,
	count(*) filter(where refund_of_id is not null) refund_count,
	coalesce(sum(amount_cents) filter(where type='income' and exclude_from_stats=0 and refund_of_id is null),0) income_cents,
	coalesce(sum(case when type='expense' and exclude_from_stats=0 then amount_cents when type='income' and refund_of_id is not null and exclude_from_stats=0 then -amount_cents else 0 end),0) expense_cents
	from transactions
	where occurred_on between ? and ? and type in ('income','expense') and exclude_from_stats=0`

func reportSummary(c *httpx.C) (any, error) {
	req, err := httpx.Bind[reportSummaryRequest](c)
	if err != nil {
		return nil, err
	}
	scope := strings.TrimSpace(req.Scope)
	var stats reportStats
	switch scope {
	case "month":
		month := strings.TrimSpace(req.Month)
		if month == "" {
			month = c.Today()[:7]
		}
		first, parseErr := time.Parse("2006-01", month)
		if parseErr != nil || month[:4] == "0000" || month > c.Today()[:7] {
			return nil, errs.BadRequest("请选择当月或过去的月份")
		}
		stats, err = loadMonthReportStats(c, first, month)
	case "year":
		year := strings.TrimSpace(req.Year)
		if year == "" {
			year = c.Now.Format("2006")
		}
		start, parseErr := httpx.Date(year, "2006")
		if parseErr != nil || start.Year() == 0 {
			return nil, errs.BadRequest("年份格式无效")
		}
		stats, err = loadYearReportStats(c, start)
	default:
		return nil, errs.BadRequest("scope 必须为 month 或 year")
	}
	if err != nil {
		return nil, err
	}

	localRes := buildLocalReportSummary(stats)
	if stats.TxCount == 0 && stats.RefundCount == 0 {
		return localRes, nil
	}
	enabled, err := isAIEnabled(c.Q)
	if err != nil || !enabled {
		return localRes, nil
	}
	rows, err := db.Select[Provider](c.Q, "select * from providers where is_default=1 order by id limit 1")
	if err != nil || len(rows) == 0 {
		return localRes, nil
	}
	r := rows[0]
	if !r.AllowDataUpload || decryptProvider(c.Q, &r) != nil {
		return localRes, nil
	}
	prompt := buildReportSummaryPrompt(stats)
	raw, _, ok := callWithTimeout(c, r, quick{}, prompt, reportSummaryTimeout)
	if !ok {
		return localRes, nil
	}
	aiRes, ok := parseAIReportSummary(raw, stats)
	if !ok {
		return localRes, nil
	}
	return aiRes, nil
}

func comparableMonthRange(first time.Time, day int) (string, string) {
	end := first.AddDate(0, 1, -1)
	if day > 0 && day < end.Day() {
		end = first.AddDate(0, 0, day-1)
	}
	return first.Format(time.DateOnly), end.Format(time.DateOnly)
}

func loadMonthReportStats(c *httpx.C, first time.Time, month string) (reportStats, error) {
	day := 0
	if month == c.Today()[:7] && c.Now.Day() < first.AddDate(0, 1, -1).Day() {
		day = c.Now.Day()
	}
	curStart, curEnd := comparableMonthRange(first, day)
	prevStart, prevEnd := comparableMonthRange(first.AddDate(0, -1, 0), day)
	lyStart, lyEnd := comparableMonthRange(first.AddDate(-1, 0, 0), day)

	cur, err := db.One[reportFlowRow](c.Q, reportFlowSQL, curStart, curEnd)
	if err != nil {
		return reportStats{}, err
	}
	prev, err := db.One[reportFlowRow](c.Q, reportFlowSQL, prevStart, prevEnd)
	if err != nil {
		return reportStats{}, err
	}
	ly, err := db.One[reportFlowRow](c.Q, reportFlowSQL, lyStart, lyEnd)
	if err != nil {
		return reportStats{}, err
	}
	cats, catMap, err := loadTopExpenseCategories(c.Q, curStart, curEnd)
	if err != nil {
		return reportStats{}, err
	}
	var limitCents int64
	overCats := 0
	budgets, err := db.Select[struct {
		CategoryID *int64 `db:"category_id"`
		LimitCents int64  `db:"limit_cents"`
	}](c.Q, "select category_id,limit_cents from budgets where month=?", month)
	if err != nil {
		return reportStats{}, err
	}
	for _, b := range budgets {
		if b.CategoryID == nil {
			limitCents = b.LimitCents
			continue
		}
		if b.LimitCents > 0 && catMap[*b.CategoryID] > b.LimitCents {
			overCats++
		}
	}
	return reportStats{
		Scope:                "month",
		Period:               month,
		IncomeCents:          cur.IncomeCents,
		ExpenseCents:         cur.ExpenseCents,
		BalanceCents:         cur.IncomeCents - cur.ExpenseCents,
		TxCount:              cur.TxCount,
		RefundCount:          cur.RefundCount,
		PrevIncomeCents:      prev.IncomeCents,
		PrevExpenseCents:     prev.ExpenseCents,
		PrevHasData:          prev.TxCount+prev.RefundCount > 0,
		LastYearExpenseCents: ly.ExpenseCents,
		LastYearHasData:      ly.TxCount+ly.RefundCount > 0,
		BudgetLimitCents:     limitCents,
		OverBudgetCats:       overCats,
		TopCategories:        cats,
	}, nil
}

func loadYearReportStats(c *httpx.C, start time.Time) (reportStats, error) {
	year := start.Format("2006")
	prevYear := start.AddDate(-1, 0, 0).Format("2006")
	curStart, curEnd := year+"-01-01", year+"-12-31"
	prevStart, prevEnd := prevYear+"-01-01", prevYear+"-12-31"

	cur, err := db.One[reportFlowRow](c.Q, reportFlowSQL, curStart, curEnd)
	if err != nil {
		return reportStats{}, err
	}
	prev, err := db.One[reportFlowRow](c.Q, reportFlowSQL, prevStart, prevEnd)
	if err != nil {
		return reportStats{}, err
	}
	cats, _, err := loadTopExpenseCategories(c.Q, curStart, curEnd)
	if err != nil {
		return reportStats{}, err
	}
	peaks, err := db.Select[struct {
		Label        string `db:"label"`
		ExpenseCents int64  `db:"expense_cents"`
	}](c.Q, `select substr(occurred_on,1,7) label,
		coalesce(sum(case when type='expense' and exclude_from_stats=0 then amount_cents when type='income' and refund_of_id is not null and exclude_from_stats=0 then -amount_cents else 0 end),0) expense_cents
		from transactions where occurred_on between ? and ? and type in ('income','expense') and exclude_from_stats=0
		group by 1 order by expense_cents desc, label asc limit 1`, curStart, curEnd)
	if err != nil {
		return reportStats{}, err
	}
	peakMonth, peakExpense := "", int64(0)
	if len(peaks) > 0 && peaks[0].ExpenseCents > 0 {
		peakMonth, peakExpense = peaks[0].Label, peaks[0].ExpenseCents
	}
	return reportStats{
		Scope:            "year",
		Period:           year,
		IncomeCents:      cur.IncomeCents,
		ExpenseCents:     cur.ExpenseCents,
		BalanceCents:     cur.IncomeCents - cur.ExpenseCents,
		TxCount:          cur.TxCount,
		RefundCount:      cur.RefundCount,
		PrevIncomeCents:  prev.IncomeCents,
		PrevExpenseCents: prev.ExpenseCents,
		PrevHasData:      prev.TxCount+prev.RefundCount > 0,
		TopCategories:    cats,
		PeakMonth:        peakMonth,
		PeakMonthExpense: peakExpense,
	}, nil
}

func loadTopExpenseCategories(q db.Query, start, end string) ([]reportTopCategory, map[int64]int64, error) {
	entries, err := allocation.SummarizeCategories(q, start, end)
	if err != nil {
		return nil, nil, err
	}
	var totalPos int64
	var rows []allocation.CategorySummary
	byID := map[int64]int64{}
	for _, e := range entries {
		if e.Type != "expense" {
			continue
		}
		if e.CategoryID != nil {
			byID[*e.CategoryID] = e.AmountCents
		}
		if e.AmountCents > 0 {
			totalPos += e.AmountCents
			rows = append(rows, e)
		}
	}
	slices.SortStableFunc(rows, func(a, b allocation.CategorySummary) int {
		return cmp.Or(cmp.Compare(b.AmountCents, a.AmountCents), cmp.Compare(a.CategoryName, b.CategoryName))
	})
	if len(rows) > 5 {
		rows = rows[:5]
	}
	top := make([]reportTopCategory, 0, len(rows))
	for _, r := range rows {
		bps := int64(0)
		if totalPos > 0 {
			bps = (r.AmountCents * 10000) / totalPos
		}
		top = append(top, reportTopCategory{Name: r.CategoryName, AmountCents: r.AmountCents, PercentBps: bps})
	}
	return top, byID, nil
}
