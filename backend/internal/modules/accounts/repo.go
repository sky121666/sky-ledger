package accounts

import (
	"sort"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/httpx"
	"sky-ledger/internal/platform/money"
)

func Get(q db.Query, id int64) (Account, error) {
	return db.One[Account](q, "select * from accounts where id=?", id)
}

func getForUpdate(q db.Query, id int64) (Account, error) {
	stmt := "select * from accounts where id=?"
	if db.IsPostgres(q) {
		stmt += " for update"
	}
	return db.One[Account](q, stmt, id)
}

// Lock acquires a row lock for a write transaction on PostgreSQL. SQLite's
// single-writer transaction already provides the equivalent serialization.
func Lock(q db.Query, id int64) error {
	return LockMany(q, id)
}

// LockMany acquires row locks in ascending ID order to avoid PostgreSQL deadlocks.
func LockMany(q db.Query, ids ...int64) error {
	if !db.IsPostgres(q) {
		return nil
	}
	sorted := make([]int64, 0, len(ids))
	for _, id := range ids {
		if id > 0 {
			sorted = append(sorted, id)
		}
	}
	sort.Slice(sorted, func(i, j int) bool { return sorted[i] < sorted[j] })
	for i, id := range sorted {
		if i > 0 && id == sorted[i-1] {
			continue
		}
		if _, err := getForUpdate(q, id); err != nil {
			return err
		}
	}
	return nil
}

func hasLogs(q db.Query, id int64) (bool, error) {
	var ok bool
	e := q.QueryRow("select exists(select 1 from account_logs where account_id=?)", id).Scan(&ok)
	return ok, e
}

func logs(c *httpx.C) (any, error) {
	p, e := c.Page(20)
	if e != nil {
		return nil, e
	}
	where := ""
	var args []any
	if s := c.Query("account_id"); s != "" {
		id, e := httpx.Positive(s)
		if e != nil {
			return nil, e
		}
		where = " where l.account_id=?"
		args = append(args, id)
	}
	if e = c.Q.QueryRow("select count(*) from account_logs l"+where, args...).Scan(&p.Total); e != nil {
		return nil, e
	}
	rows, e := db.Select[Log](c.Q, `select l.*,a.name account_name,a.initial_balance_cents+sum(l.delta_cents) over(partition by l.account_id order by l.occurred_on asc,l.id asc) balance_after_cents from account_logs l join accounts a on a.id=l.account_id`+where+" order by l.occurred_on desc,l.id desc limit ? offset ?", append(args, p.Size, p.Offset())...)
	return struct {
		httpx.Page
		Items []Log `json:"items"`
	}{p, rows}, e
}

func Net(q db.Query, full bool) (FullWorth, error) {
	var n FullWorth
	rows, e := db.Select[Balance](q, "select type,sum(balance_cents) balance_cents,type in ('credit','loan') is_liability from accounts where is_archived=0 group by type")
	if e != nil {
		return n, e
	}
	n.ByType = rows
	for _, r := range rows {
		dest := &n.TotalAssetsCents
		if r.IsLiability {
			dest = &n.TotalLiabilitiesCents
		}
		*dest, e = money.Add(*dest, r.BalanceCents)
		if e != nil {
			return n, e
		}
	}
	if full {
		e = q.QueryRow("select coalesce(sum(remaining_cents) filter(where direction='lent'),0),coalesce(sum(remaining_cents) filter(where direction='borrowed'),0) from lendings where status='open'").Scan(&n.LendingReceivableCents, &n.LendingPayableCents)
		if e != nil {
			return n, e
		}
		n.TotalAssetsCents, e = money.Add(n.TotalAssetsCents, n.LendingReceivableCents)
		if e != nil {
			return n, e
		}
		n.TotalLiabilitiesCents, e = money.Add(n.TotalLiabilitiesCents, n.LendingPayableCents)
		if e != nil {
			return n, e
		}
	}
	n.NetAssetsCents, e = money.Add(n.TotalAssetsCents, -n.TotalLiabilitiesCents)
	return n, e
}
