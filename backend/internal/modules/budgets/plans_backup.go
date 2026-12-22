package budgets

import (
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

// ValidatePlansBackup runs inside the archive transaction. Receipts outlive
// mutable budgets, so verify their own arithmetic (SQL CHECK), not current limits.
func ValidatePlansBackup(q db.Query) error {
	if _, err := readSubscriptions(q, 0); err != nil {
		return err
	}
	goals, err := loadGoals(q, 0)
	if err != nil {
		return err
	}
	for _, g := range goals {
		minVersion := int64(1 + len(g.Entries))
		for _, e := range g.Entries {
			if e.Revoked {
				minVersion++
			}
		}
		if g.Version < minVersion {
			return errs.Invalid()
		}
	}
	months, err := db.Select[struct {
		Month string `json:"source_month"`
	}](q, "select distinct source_month from budget_rollovers")
	if err != nil {
		return err
	}
	for _, v := range months {
		t, err := httpx.Date(v.Month, "2006-01")
		if err != nil || t.Year() < 1 || v.Month == "9999-12" {
			return errs.Invalid()
		}
	}
	return nil
}
