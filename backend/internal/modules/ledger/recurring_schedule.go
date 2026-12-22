package ledger

import (
	"time"

	"sky-ledger/internal/platform/httpx"
)

// Work in calendar dates (UTC midnight), independent of DST or the server time zone.
type recurringSchedule struct {
	first     time.Time
	frequency string
	anchor    int
}

func newRecurringSchedule(first, frequency string, anchor int) (recurringSchedule, error) {
	t, err := httpx.Date(first, time.DateOnly)
	if err != nil {
		return recurringSchedule{}, err
	}
	if anchor < 1 || anchor > 31 {
		anchor = t.Day()
	}
	return recurringSchedule{t, frequency, anchor}, nil
}

// at returns the original due date at index zero. Subsequent months use the
// original anchor, including when a shorter month has clamped the prior day.
func (s recurringSchedule) at(index int) string {
	if index == 0 {
		return s.first.Format(time.DateOnly)
	}
	switch s.frequency {
	case "daily":
		return s.first.AddDate(0, 0, index).Format(time.DateOnly)
	case "weekly":
		return s.first.AddDate(0, 0, index*7).Format(time.DateOnly)
	default:
		last := time.Date(s.first.Year(), s.first.Month()+time.Month(index)+1, 0, 0, 0, 0, 0, time.UTC)
		return last.AddDate(0, 0, min(s.anchor, last.Day())-last.Day()).Format(time.DateOnly)
	}
}

func (s recurringSchedule) through(date string) int {
	if date < s.first.Format(time.DateOnly) {
		return 0
	}
	t, _ := time.Parse(time.DateOnly, date) // caller supplies a validated calendar date
	switch s.frequency {
	case "daily":
		return int((t.Unix()-s.first.Unix())/86400) + 1
	case "weekly":
		return int((t.Unix()-s.first.Unix())/(7*86400)) + 1
	default:
		months := (t.Year()-s.first.Year())*12 + int(t.Month()-s.first.Month())
		if s.at(months) <= date {
			return months + 1
		}
		return months
	}
}

// AdvanceDate moves a YYYY-MM-DD date forward by frequency while preserving monthly anchorDay.
func AdvanceDate(dateStr, freq string, anchorDay int) string {
	s, err := newRecurringSchedule(dateStr, freq, anchorDay)
	if err != nil {
		return ""
	}
	return s.at(1)
}
