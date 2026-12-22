package budgets

import (
	"sort"
	"strings"
	"time"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"

	"github.com/gin-gonic/gin"
)

type subscriptionInput struct {
	Name      string `json:"name"`
	Amount    int64  `json:"amount_cents"`
	Frequency string `json:"frequency"`
	Anchor    string `json:"anchor_on"`
	Reminder  *int   `json:"reminder_days"`
	Status    string `json:"status"`
	Version   int64  `json:"version"`
	Key       string `json:"client_key,omitempty"`
}

type subscription struct {
	subscriptionInput
	ID        int64  `json:"id"`
	NameKey   string `json:"-" db:"name_key"`
	Next      string `json:"next_on"`
	Remind    bool   `json:"remind"`
	Recurring bool   `json:"has_recurring"`
}

func (s subscriptionInput) valid() bool {
	return s.Name != "" && validText(s.Name, 80) && s.Amount > 0 && s.Amount <= maxPlanCents &&
		httpx.In(s.Frequency, "weekly monthly yearly") && validDay(s.Anchor) &&
		s.Reminder != nil && *s.Reminder >= 0 && *s.Reminder <= 30 && httpx.In(s.Status, "active paused cancelled")
}

// Compute every occurrence from the original anchor, including the first day.
// Reusing the clamped February date would shift the rest of the year.
func nextCharge(anchor, frequency, today string) string {
	if anchor >= today {
		return anchor
	}
	a, _ := time.Parse(time.DateOnly, anchor)
	t, _ := time.Parse(time.DateOnly, today)
	if frequency == "weekly" {
		days := (t.Unix() - a.Unix()) / 86400
		return a.AddDate(0, 0, int((days+6)/7)*7).Format(time.DateOnly)
	}
	months := (t.Year()-a.Year())*12 + int(t.Month()-a.Month())
	step := 1
	if frequency == "yearly" {
		step = 12
	}
	at := func(n int) time.Time {
		last := time.Date(a.Year(), a.Month()+time.Month(n)+1, 0, 0, 0, 0, 0, time.UTC)
		return last.AddDate(0, 0, min(a.Day(), last.Day())-last.Day())
	}
	n := months / step * step
	next := at(n)
	if next.Before(t) {
		next = at(n + step)
	}
	return next.Format(time.DateOnly)
}

func readSubscriptions(q db.Query, id int64) ([]subscription, error) {
	stmt := "select * from subscriptions"
	var args []any
	if id > 0 {
		stmt += " where id=?"
		args = []any{id}
	}
	items, err := db.Select[subscription](q, stmt+" order by id", args...)
	if err != nil {
		return nil, err
	}
	for i := range items {
		s := &items[i]
		if !s.valid() || s.NameKey != strings.ToLower(s.Name) || !planKey.MatchString(s.Key) {
			return nil, errs.Invalid()
		}
		s.Key = ""
	}
	return items, nil
}

func scheduledSubscriptions(c *httpx.C) ([]subscription, error) {
	items, err := readSubscriptions(c.Q, c.ID)
	if err != nil {
		return nil, err
	}
	existing, err := recurringExpenses(c.Q)
	if err != nil {
		return nil, err
	}
	today := c.Today()
	var paid map[charge]bool
	for i := range items {
		s := &items[i]
		s.Recurring = existing[charge{s.NameKey, s.Amount}]
		if s.Status != "active" {
			continue
		}
		s.Next = nextCharge(s.Anchor, s.Frequency, today)
		if s.Next == today {
			if paid == nil {
				paid, err = paidSubscriptions(c.Q, today)
				if err != nil {
					return nil, err
				}
			}
			if paid[charge{s.NameKey, s.Amount}] {
				s.Next = nextCharge(s.Anchor, s.Frequency, c.Now.AddDate(0, 0, 1).Format(time.DateOnly))
			}
		}
		s.Remind = s.Next <= c.Now.AddDate(0, 0, *s.Reminder).Format(time.DateOnly)
	}
	sort.SliceStable(items, func(i, j int) bool {
		a, b := items[i], items[j]
		if a.Status != b.Status {
			return a.Status == "active" || b.Status == "cancelled"
		}
		return a.Next < b.Next
	})
	return items, nil
}

func listSubscriptions(c *httpx.C) (any, error) {
	items, err := scheduledSubscriptions(c)
	return gin.H{"today": c.Today(), "items": items}, err
}

func saveSubscription(c *httpx.C) (any, error) {
	b, err := httpx.Bind[subscriptionInput](c)
	if err != nil {
		return nil, err
	}
	b.Name = strings.TrimSpace(b.Name)
	if !b.valid() {
		return nil, errs.Invalid()
	}
	args := []any{b.Name, strings.ToLower(b.Name), b.Amount, b.Frequency, b.Anchor, *b.Reminder, b.Status}
	if c.ID == 0 {
		if !planKey.MatchString(b.Key) || b.Version != 0 || b.Status != "active" {
			return nil, errs.Invalid()
		}
		c.ID, err = db.Insert(c.Q, `insert into subscriptions(name,name_key,amount_cents,frequency,anchor_on,reminder_days,status,client_key,version)
			values(?,?,?,?,?,?,?,?,1)`, append(args, b.Key)...)
	} else {
		if b.Key != "" || b.Version < 1 {
			return nil, errs.Invalid()
		}
		err = checkChanged(c.Q.Exec(`update subscriptions set name=?,name_key=?,amount_cents=?,frequency=?,anchor_on=?,reminder_days=?,status=?,version=version+1
			where id=? and version=? and status<>'cancelled'`, append(args, c.ID, b.Version)...))
	}
	if err != nil {
		return nil, err
	}
	items, err := scheduledSubscriptions(c)
	if err != nil {
		return nil, err
	}
	if len(items) == 0 {
		return nil, errs.NotFound("订阅不存在")
	}
	return items[0], nil
}

// Subscriptions have no account binding. Match actual expense postings at
// their original amount, even when a partial refund was received elsewhere.
func paidSubscriptions(q db.Query, day string) (map[charge]bool, error) {
	rows, err := q.Query(`select remark,amount_cents from transactions
		where occurred_on=? and type='expense' and remark<>'' and refund_of_id is null`, day)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := map[charge]bool{}
	for rows.Next() {
		var key charge
		if err = rows.Scan(&key.name, &key.amount); err != nil {
			return nil, err
		}
		key.name = strings.ToLower(strings.TrimSpace(key.name))
		result[key] = true
	}
	return result, rows.Err()
}
