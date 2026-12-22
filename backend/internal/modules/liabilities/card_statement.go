package liabilities

import (
	"slices"
	"time"

	"sky-ledger/internal/modules/accounts"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/money"
)

type cardItem struct {
	TransactionID *int64 `json:"transaction_id"`
	RefundOfID    *int64 `json:"refund_of_id"`
	Kind          string `json:"kind"`
	OccurredOn    string `json:"occurred_on"`
	Remark        string `json:"remark"`
	DeltaCents    int64  `json:"delta_cents"`
	AppliedCents  int64  `json:"applied_cents"`
}

type cardStatement struct {
	AccountID             int64        `json:"account_id"`
	Settings              cardSettings `json:"settings"`
	AsOf                  string       `json:"as_of"`
	StatementStart        string       `json:"statement_start"`
	StatementOn           string       `json:"statement_on"`
	NextStatementOn       string       `json:"next_statement_on"`
	DueOn                 string       `json:"due_on"`
	DaysUntilDue          int          `json:"days_until_due"`
	CarryCents            int64        `json:"carry_cents"`
	BilledCents           int64        `json:"billed_cents"`
	PaidCents             int64        `json:"paid_cents"`
	OffsetCents           int64        `json:"offset_cents"`
	RemainingCents        int64        `json:"remaining_cents"`
	UnbilledCents         int64        `json:"unbilled_cents"`
	DebtCents             int64        `json:"debt_cents"`
	AvailableCents        int64        `json:"available_cents"`
	MinimumCents          int64        `json:"minimum_cents"`
	MinimumRemainingCents int64        `json:"minimum_remaining_cents"`
	Items                 []cardItem   `json:"items"`
}

// Always anchor to the target month. Adding a month to January 31 may skip February.
func monthDay(t time.Time, shift, day int) time.Time {
	last := time.Date(t.Year(), t.Month()+time.Month(shift)+1, 0, 0, 0, 0, 0, time.UTC)
	return last.AddDate(0, 0, min(day, last.Day())-last.Day())
}

func lastStatement(t time.Time, day int) time.Time {
	if current := monthDay(t, 0, day); !current.After(t) {
		return current
	}
	return monthDay(t, -1, day)
}

func newStatement(a accounts.Account, s cardSettings, asOf time.Time) cardStatement {
	closeDate := lastStatement(asOf, s.StatementDay)
	due := monthDay(closeDate, 0, s.DueDay)
	if !due.After(closeDate) {
		due = monthDay(closeDate, 1, s.DueDay)
	}
	return cardStatement{
		AccountID: a.ID, Settings: s, AsOf: asOf.Format(time.DateOnly),
		StatementStart:  monthDay(closeDate, -1, s.StatementDay).AddDate(0, 0, 1).Format(time.DateOnly),
		StatementOn:     closeDate.Format(time.DateOnly),
		NextStatementOn: monthDay(closeDate, 1, s.StatementDay).Format(time.DateOnly),
		DueOn:           due.Format(time.DateOnly), DaysUntilDue: int(due.Sub(asOf) / (24 * time.Hour)),
		CarryCents: s.OpeningCents, BilledCents: max(0, s.OpeningCents), Items: []cardItem{},
	}
}

// Use live transactions, including those excluded from statistics. Account
// logs also contain reversals, so only include independent account postings.
const cardMovements = `
select t.id as transaction_id,t.refund_of_id,
	case when t.to_account_id=? then 'payment' when t.type='transfer' then 'transfer_out'
	     when t.refund_of_id is not null then 'refund' else t.type end as kind,
	t.occurred_on,coalesce(t.remark,'') as remark,
	case when t.to_account_id=? or t.type='income' then -t.amount_cents else t.amount_cents end as delta_cents,
	coalesce(original.occurred_on,'') as original_on,0 as log_id
from transactions t left join transactions original on original.id=t.refund_of_id and original.account_id=?
where (t.account_id=? or t.to_account_id=?) and t.occurred_on<=?
union all
select null,null,case l.type when 'payment' then 'installment' when 'repayment' then 'lending' else 'adjustment' end,
	l.occurred_on,coalesce(l.remark,''),l.delta_cents,'',l.id
from account_logs l where l.account_id=? and l.transaction_id is null
	and l.type in ('adjustment','payment','repayment') and l.occurred_on<=?
order by occurred_on,log_id,transaction_id`

func buildStatement(q db.Query, a accounts.Account, s cardSettings, asOf time.Time) (cardStatement, error) {
	b := newStatement(a, s, asOf)
	id := a.ID
	rows, err := q.Query(cardMovements, id, id, id, id, id, b.AsOf, id, b.AsOf)
	if err != nil {
		return b, err
	}
	defer rows.Close()
	net := s.OpeningCents
	for rows.Next() {
		var item cardItem
		var originalOn string
		var logID int64
		if err = rows.Scan(&item.TransactionID, &item.RefundOfID, &item.Kind, &item.OccurredOn, &item.Remark, &item.DeltaCents, &originalOn, &logID); err != nil {
			return b, err
		}
		net, err = money.Add(net, item.DeltaCents)
		if err != nil {
			return b, err
		}
		if item.OccurredOn <= b.StatementOn {
			b.BilledCents = max(0, net)
			if item.OccurredOn < b.StatementStart {
				b.CarryCents = net
				continue
			}
		} else if item.DeltaCents < 0 && (originalOn <= b.StatementOn || originalOn > b.AsOf) {
			// A refund of a new purchase on this card offsets only unbilled
			// charges. A purchase not yet posted as of this date cannot
			// absorb the credit, so treat that as a general credit instead.
			left := b.BilledCents - b.PaidCents - b.OffsetCents
			item.AppliedCents = -max(-left, item.DeltaCents)
			if item.Kind == "payment" {
				b.PaidCents += item.AppliedCents
			} else {
				b.OffsetCents += item.AppliedCents
			}
		}
		b.Items = append(b.Items, item)
	}
	if err = rows.Err(); err != nil {
		return b, err
	}
	slices.Reverse(b.Items)
	b.DebtCents = max(0, net)
	b.RemainingCents = b.BilledCents - b.PaidCents - b.OffsetCents
	b.UnbilledCents = max(0, b.DebtCents-b.RemainingCents)
	b.AvailableCents = max(0, max(0, a.CreditLimitCents)-b.DebtCents)
	b.MinimumCents = minimumDue(b.BilledCents, s)
	b.MinimumRemainingCents = max(0, b.MinimumCents-b.PaidCents-b.OffsetCents)
	return b, nil
}

func minimumDue(billed int64, s cardSettings) int64 {
	if s.ManualMinimumCents != nil {
		return min(billed, *s.ManualMinimumCents)
	}
	// Round up to the next cent without multiplying a full int64 by 10000.
	ratio := (billed/10000)*s.MinimumBPS + (billed%10000*s.MinimumBPS+9999)/10000
	return min(billed, max(s.MinimumFloorCents, ratio))
}
