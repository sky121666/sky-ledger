package ledger

import (
	"sky-ledger/internal/platform/allocation"
	"sky-ledger/internal/platform/db"
)

type CategoryAllocation = allocation.Entry

// CategoryAllocations returns signed category rows over an inclusive date range.
// Refunds have Type expense, a negative amount and their actual refund date.
func CategoryAllocations(q db.Query, start, end string) ([]CategoryAllocation, error) {
	return allocation.Categories(q, start, end)
}
