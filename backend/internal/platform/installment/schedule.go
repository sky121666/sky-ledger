// Package installment derives monthly repayment progress from principal in cents.
package installment

import (
	"time"

	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/money"
)

type Schedule struct {
	TotalCents       int64  `json:"total_cents"`
	RemainingCents   int64  `json:"remaining_cents"`
	InstallmentCents int64  `json:"installment_cents"`
	TotalPeriods     int64  `json:"total_periods"`
	PaidPeriods      int64  `json:"paid_periods"`
	DueDay           int64  `json:"due_day"`
	NextDueDate      string `json:"next_due_date"`
}

// Recount keeps the supplied due date as the anchor for new and edited plans.
func (s Schedule) Recount() Schedule {
	if s.TotalCents <= 0 || s.InstallmentCents <= 0 {
		return s
	}
	// Older clients omitted total_periods, which defaulted to one.
	periods := 1 + (s.TotalCents-1)/s.InstallmentCents
	if s.TotalPeriods <= 1 || s.TotalPeriods > periods {
		s.TotalPeriods = periods
	}
	s.PaidPeriods = min((s.TotalCents-s.RemainingCents)/s.InstallmentCents, s.TotalPeriods-1)
	if s.RemainingCents == 0 {
		s.PaidPeriods = s.TotalPeriods
	}
	return s
}

// Current repairs legacy plans where each payment advanced the date by one
// month. Leave imported opening balances and manually rescheduled dates alone.
func (s Schedule) Current() Schedule {
	current := s.Recount()
	if s.PaidPeriods <= 0 || current.PaidPeriods == s.PaidPeriods || s.RemainingCents <= 0 || s.RemainingCents >= s.TotalCents {
		return current
	}
	// Legacy automatic advances always landed on due_day (clamped to month end).
	if anchor, err := s.shift(0); err != nil || anchor != s.NextDueDate {
		return current
	}
	if date, err := s.shift(current.PaidPeriods - s.PaidPeriods); err == nil {
		current.NextDueDate = date
	}
	return current
}

// Pay applies a payment to the current schedule. Only fully covered
// installments advance the date. A settled plan has no new due date.
func (s Schedule) Pay(cents int64) (Schedule, error) {
	if cents <= 0 || cents > s.RemainingCents || s.InstallmentCents <= 0 {
		return s, errs.Invalid()
	}
	s = s.Current()
	next := s
	next.RemainingCents -= cents
	next = next.Recount()
	if next.RemainingCents > 0 && next.PaidPeriods != s.PaidPeriods {
		date, err := s.shift(next.PaidPeriods - s.PaidPeriods)
		if err != nil {
			return s, err
		}
		next.NextDueDate = date
	}
	return next, nil
}

func (s Schedule) shift(months int64) (string, error) {
	if s.NextDueDate == "" {
		return "", nil
	}
	t, err := time.Parse(time.DateOnly, s.NextDueDate)
	if err != nil || s.DueDay < 1 || s.DueDay > 31 || months < -120000 || months > 120000 {
		return "", errs.Invalid()
	}
	first := t.AddDate(0, int(months), 1-t.Day())
	if first.Year() < 1 || first.Year() > 9999 {
		return "", errs.Invalid()
	}
	day := min(int(s.DueDay), first.AddDate(0, 1, -1).Day())
	return first.AddDate(0, 0, day-1).Format(time.DateOnly), nil
}

// DueCents includes any rounding difference in the final installment.
func (s Schedule) DueCents() int64 {
	if s.RemainingCents <= 0 || s.InstallmentCents <= 0 {
		return 0
	}
	s = s.Recount()
	if s.PaidPeriods == s.TotalPeriods-1 {
		return s.RemainingCents
	}
	paid := s.TotalCents - s.RemainingCents
	return min(s.RemainingCents, s.InstallmentCents-paid%s.InstallmentCents)
}

// DueBetween evaluates the date after correcting legacy counters.
func DueBetween(active []Schedule, from, through string) (count, cents int64, err error) {
	for _, raw := range active {
		s := raw.Current()
		if s.NextDueDate == "" || s.NextDueDate < from || s.NextDueDate > through {
			continue
		}
		if due := s.DueCents(); due > 0 {
			cents, err = money.Add(cents, due)
			if err != nil {
				return 0, 0, err
			}
			count++
		}
	}
	return count, cents, nil
}
