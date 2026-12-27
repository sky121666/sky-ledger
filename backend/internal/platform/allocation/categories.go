// Package allocation is the common category view for reporting, budgets and
// alerts. Never use these expanded rows to post money or count transactions.
package allocation

import (
	"cmp"
	"math/bits"
	"slices"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/money"
)

type Entry struct {
	TransactionID int64
	AccountID     int64
	OccurredOn    string
	Type          string
	CategoryID    *int64
	CategoryName  string
	CategoryIcon  string
	CategoryColor string
	AmountCents   int64
	RefundOfID    *int64
}

type CategorySummary struct {
	Type          string
	CategoryID    *int64
	CategoryName  string
	CategoryIcon  string
	CategoryColor string
	AmountCents   int64
	TxCount       int64
}

// Aggregate all non-split rows directly in SQL; only split transactions and
// their refunds need Go-side largest-remainder apportionment.
// Resolve refund parent categories via PK lookup instead of hashing the entire transactions table.
const unsplitSummarySQL = `select
	case when t.refund_of_id is not null then 'expense' else t.type end typ,
	k.id category_id,
	coalesce(k.name,'未分类') name,
	coalesce(k.icon,'circle') icon,
	coalesce(k.color,'') color,
	coalesce(sum(case when t.refund_of_id is not null then -t.amount_cents else t.amount_cents end),0) amount_cents,
	count(*) filter(where t.refund_of_id is null) tx_count
from (
	select t.type, t.amount_cents, t.refund_of_id,
		case when t.refund_of_id is null then t.category_id
		     else (select orig.category_id from transactions orig where orig.id=t.refund_of_id) end resolved_category_id
	from transactions t
	where t.occurred_on between ? and ? and t.exclude_from_stats=0 and t.type<>'transfer'
	  and not exists (select 1 from transaction_splits s where s.transaction_id=coalesce(t.refund_of_id,t.id))
) t
left join categories k on k.id=t.resolved_category_id
group by 1,2,3,4,5`

const splitCategoryRows = `with period_rows as (
	select id,type,account_id,occurred_on,category_id,amount_cents,refund_of_id
	from transactions t
	where t.occurred_on between ? and ? and t.exclude_from_stats=0 and t.type<>'transfer'
	  and exists (select 1 from transaction_splits s where s.transaction_id=coalesce(t.refund_of_id,t.id))
), relevant as (
	select * from period_rows
	union all
	select r.id,r.type,r.account_id,r.occurred_on,r.category_id,r.amount_cents,r.refund_of_id
	from transactions r where r.occurred_on<? and r.exclude_from_stats=0 and r.refund_of_id in (
		select distinct p.refund_of_id from period_rows p where p.refund_of_id is not null)
)
select t.id,t.account_id,t.occurred_on,t.type,k.id,coalesce(k.name,'未分类'),coalesce(k.icon,'circle'),coalesce(k.color,''),
	coalesce(s.amount_cents,t.amount_cents),t.refund_of_id,t.amount_cents
from relevant t
left join transaction_splits s on s.transaction_id=coalesce(t.refund_of_id,t.id)
left join categories k on k.id=coalesce(s.category_id,t.category_id,case when t.refund_of_id is not null then (select orig.category_id from transactions orig where orig.id=t.refund_of_id) end)
order by coalesce(t.refund_of_id,t.id),t.occurred_on,t.id,s.category_id`

// Fetch earlier refunds only for split expenses refunded in this period.
// Their remaining category balances determine how the next cents are rounded.
// Excluded refunds have no effect on a later period's category statistics.
const categoryRows = `with period_rows as (
	select id,type,account_id,occurred_on,category_id,amount_cents,refund_of_id
	from transactions where occurred_on between ? and ? and exclude_from_stats=0 and type<>'transfer'
), relevant as (
	select * from period_rows
	union all
	select r.id,r.type,r.account_id,r.occurred_on,r.category_id,r.amount_cents,r.refund_of_id
	from transactions r where r.occurred_on<? and r.exclude_from_stats=0 and r.refund_of_id in (
		select p.refund_of_id from period_rows p where exists
		(select 1 from transaction_splits s where s.transaction_id=p.refund_of_id))
)
select t.id,t.account_id,t.occurred_on,t.type,k.id,coalesce(k.name,'未分类'),coalesce(k.icon,'circle'),coalesce(k.color,''),
	coalesce(s.amount_cents,t.amount_cents),t.refund_of_id,t.amount_cents
from relevant t
left join transactions orig on orig.id=t.refund_of_id
left join transaction_splits s on s.transaction_id=coalesce(t.refund_of_id,t.id)
left join categories k on k.id=coalesce(s.category_id,t.category_id,orig.category_id)
order by coalesce(t.refund_of_id,t.id),t.occurred_on,t.id,s.category_id`

func Categories(q db.Query, start, end string) ([]Entry, error) {
	out := []Entry{}
	err := walkQuery(q, categoryRows, start, end, func(e Entry) error {
		out = append(out, e)
		return nil
	})
	return out, err
}

func SummarizeCategories(q db.Query, start, end string) ([]CategorySummary, error) {
	type key struct {
		typ string
		id  int64
	}
	byKey := map[key]*CategorySummary{}
	rows, err := q.Query(unsplitSummarySQL, start, end)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var s CategorySummary
		if err = rows.Scan(&s.Type, &s.CategoryID, &s.CategoryName, &s.CategoryIcon, &s.CategoryColor, &s.AmountCents, &s.TxCount); err != nil {
			return nil, err
		}
		var cid int64
		if s.CategoryID != nil {
			cid = *s.CategoryID
		}
		k := key{s.Type, cid}
		cur := s
		byKey[k] = &cur
	}
	if err = rows.Err(); err != nil {
		return nil, err
	}
	err = walkQuery(q, splitCategoryRows, start, end, func(e Entry) error {
		var cid int64
		if e.CategoryID != nil {
			cid = *e.CategoryID
		}
		k := key{e.Type, cid}
		cur, ok := byKey[k]
		if !ok {
			cur = &CategorySummary{Type: e.Type, CategoryID: e.CategoryID, CategoryName: e.CategoryName, CategoryIcon: e.CategoryIcon, CategoryColor: e.CategoryColor}
			byKey[k] = cur
		}
		if e.RefundOfID == nil {
			cur.TxCount++
		}
		var addErr error
		cur.AmountCents, addErr = money.Add(cur.AmountCents, e.AmountCents)
		return addErr
	})
	if err != nil {
		return nil, err
	}
	out := make([]CategorySummary, 0, len(byKey))
	for _, s := range byKey {
		out = append(out, *s)
	}
	return out, nil
}

func MonthlyExpenses(q db.Query, month string) (map[int64]int64, error) {
	items, err := SummarizeCategories(q, month, month+"-99")
	if err != nil {
		return nil, err
	}
	net := make(map[int64]int64, len(items))
	for _, s := range items {
		if s.Type != "expense" || s.CategoryID == nil {
			continue
		}
		n, err := money.Add(net[*s.CategoryID], s.AmountCents)
		if err != nil {
			return nil, err
		}
		net[*s.CategoryID] = n
	}
	return net, nil
}

func walkQuery(q db.Query, query, start, end string, visit func(Entry) error) error {
	rows, err := q.Query(query, start, end, start)
	if err != nil {
		return err
	}
	defer rows.Close()
	var parts []Entry
	var gross int64
	var refunds refundBalance
	flush := func() error {
		if len(parts) == 0 {
			return nil
		}
		if parts[0].RefundOfID != nil {
			if err := refunds.apply(parts, gross); err != nil {
				return err
			}
		}
		for _, p := range parts {
			if p.OccurredOn >= start && p.AmountCents != 0 {
				if err := visit(p); err != nil {
					return err
				}
			}
		}
		parts = parts[:0]
		return nil
	}
	for rows.Next() {
		var e Entry
		var amount int64
		err = rows.Scan(&e.TransactionID, &e.AccountID, &e.OccurredOn, &e.Type, &e.CategoryID, &e.CategoryName, &e.CategoryIcon, &e.CategoryColor, &e.AmountCents, &e.RefundOfID, &amount)
		if err != nil {
			return err
		}
		if len(parts) > 0 && parts[0].TransactionID != e.TransactionID {
			if err = flush(); err != nil {
				return err
			}
		}
		gross = amount
		parts = append(parts, e)
	}
	if err = rows.Err(); err != nil {
		return err
	}
	return flush()
}

type refundBalance struct {
	parent int64
	left   []int64
}

// Apportion each refund against unrefunded cents. Largest remainders win,
// breaking ties by ascending category ID (the SQL order). This bounds every
// category, even for many one-cent refunds or an exact final reimbursement.
func (b *refundBalance) apply(parts []Entry, amount int64) error {
	if len(parts) == 1 {
		parts[0].Type = "expense"
		parts[0].AmountCents = -amount
		return nil
	}
	parent := *parts[0].RefundOfID
	if b.parent != parent {
		b.parent = parent
		b.left = make([]int64, len(parts))
		for i, p := range parts {
			b.left[i] = p.AmountCents
		}
	}
	var total int64
	for _, weight := range b.left {
		var err error
		total, err = money.Add(total, weight)
		if err != nil {
			return err
		}
	}
	if total < amount || amount <= 0 || len(b.left) != len(parts) {
		return errs.Invalid()
	}
	type fraction struct {
		index     int
		remainder uint64
	}
	order := make([]fraction, len(parts))
	extra := amount
	for i, weight := range b.left {
		// 128-bit product, quotient bounded by weight because amount <= total.
		hi, lo := bits.Mul64(uint64(weight), uint64(amount))
		whole, rem := bits.Div64(hi, lo, uint64(total))
		order[i] = fraction{i, rem}
		parts[i].Type = "expense"
		parts[i].AmountCents = -int64(whole)
		extra -= int64(whole)
	}
	slices.SortStableFunc(order, func(a, b fraction) int { return cmp.Compare(b.remainder, a.remainder) })
	for _, f := range order[:extra] {
		parts[f.index].AmountCents--
	}
	for i, p := range parts {
		b.left[i] += p.AmountCents
	}
	return nil
}
