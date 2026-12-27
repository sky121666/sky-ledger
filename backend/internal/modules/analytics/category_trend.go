package analytics

import (
	"time"

	"sky-ledger/internal/modules/ledger"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
	"sky-ledger/internal/platform/money"
)

func CategoryTrend(q db.Query, categoryID int64, typ string, months int, endMonth time.Time) (CategoryTrendResult, error) {
	var result CategoryTrendResult
	if categoryID < 0 || !httpx.In(typ, "expense income") || (months != 6 && months != 12) {
		return result, errs.Invalid()
	}
	endMonth = monthStart(endMonth)
	result = CategoryTrendResult{Name: "未分类", Type: typ, Months: months, EndMonth: endMonth.Format("2006-01"), Items: make([]CategoryTrendPoint, months)}
	if categoryID > 0 {
		category, err := db.One[Category](q, "select id as category_id,name,icon,coalesce(color,'') as category_color from categories where id=?", categoryID)
		if err != nil {
			return result, err
		}
		result.CategoryID, result.Name, result.Icon, result.CategoryColor = category.CategoryID, category.Name, category.Icon, category.CategoryColor
	}
	start := endMonth.AddDate(0, 1-months, 0)
	end := endMonth.AddDate(0, 1, -1)
	entries, err := ledger.CategoryAllocations(q, start.Format(time.DateOnly), end.Format(time.DateOnly))
	if err != nil {
		return result, err
	}
	byMonth := make(map[string]*CategoryTrendPoint, months)
	for i := range result.Items {
		point := &result.Items[i]
		point.Month = start.AddDate(0, i, 0).Format("2006-01")
		byMonth[point.Month] = point
	}
	for _, entry := range entries {
		if entry.Type != typ || (entry.CategoryID == nil && categoryID != 0) || (entry.CategoryID != nil && *entry.CategoryID != categoryID) {
			continue
		}
		point := byMonth[entry.OccurredOn[:7]]
		point.AmountCents, err = money.Add(point.AmountCents, entry.AmountCents)
		if err != nil {
			return result, err
		}
		if entry.RefundOfID == nil {
			point.TxCount++
		}
	}
	for _, point := range result.Items {
		result.TotalCents, err = money.Add(result.TotalCents, point.AmountCents)
		if err != nil {
			return result, err
		}
	}
	result.AvgCents = result.TotalCents / int64(months)
	return result, nil
}
