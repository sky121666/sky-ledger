package ledger

import (
	"sky-ledger/internal/platform/allocation"
	"sky-ledger/internal/platform/db"
)

type CategoryAllocation = allocation.Entry
type CategorySummary = allocation.CategorySummary

// CategoryAllocations returns signed category rows over an inclusive date range.
// Refunds have Type expense, a negative amount and their actual refund date.
func CategoryAllocations(q db.Query, start, end string) ([]CategoryAllocation, error) {
	return allocation.Categories(q, start, end)
}

// SummarizeCategories aggregates category totals in SQL for unsplit rows and
// apportions split rows in Go, returning signed totals per (type, category).
func SummarizeCategories(q db.Query, start, end string) ([]CategorySummary, error) {
	return allocation.SummarizeCategories(q, start, end)
}
