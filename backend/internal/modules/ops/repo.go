package ops

import (
	"slices"
	"strings"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

func columns(q db.Query, t string) ([]string, error) {
	stmt := "select name from pragma_table_info(?) where name<>'api_key' order by cid"
	if db.IsPostgres(q) {
		stmt = "select column_name from information_schema.columns where table_schema=current_schema() and table_name=? and column_name<>'api_key' order by ordinal_position"
	}
	rows, e := q.Query(stmt, t)
	if e != nil {
		return nil, e
	}
	defer rows.Close()
	var fields []string
	for rows.Next() {
		var s string
		if e = rows.Scan(&s); e != nil {
			return nil, e
		}
		fields = append(fields, s)
	}
	return fields, rows.Err()
}

func isFlag(k string) bool {
	return strings.HasPrefix(k, "is_") || httpx.In(k, "needs_restock allow_data_upload allow_private_ip exclude_from_stats")
}

func dump(q db.Query, t string) ([]httpx.Patch, error) {
	fields, e := columns(q, t)
	if e != nil {
		return nil, e
	}
	if len(fields) == 0 {
		return nil, errs.Internal("备份表结构异常")
	}
	order := "id"
	if !slices.Contains(fields, order) {
		order = strings.Join(fields, ",")
	}
	rows, e := q.Query("select " + strings.Join(fields, ",") + " from " + t + " order by " + order)
	if e != nil {
		return nil, e
	}
	defer rows.Close()
	out := []httpx.Patch{}
	values := make([]any, len(fields))
	dest := make([]any, len(fields))
	for i := range values {
		dest[i] = &values[i]
	}
	for rows.Next() {
		if e = rows.Scan(dest...); e != nil {
			return nil, e
		}
		r := httpx.Patch{}
		for i, k := range fields {
			v := values[i]
			if v != nil && isFlag(k) {
				v = v == int64(1)
			}
			if e = r.Set(k, v); e != nil {
				return nil, e
			}
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

func checkBalances(q db.Query) error {
	var bad bool
	e := q.QueryRow(`select exists(select 1 from accounts a where (type in ('credit','loan') and balance_cents<0) or balance_cents!=initial_balance_cents+coalesce((select sum(delta_cents) from account_logs where account_id=a.id),0))
 or exists(select 1 from transactions t join categories k on k.id=t.category_id where t.type<>k.type)
 or exists(select 1 from transactions t left join transactions orig on orig.id=t.refund_of_id where t.refund_of_id is not null and (t.type<>'income' or t.category_id is not null or t.refund_of_id=t.id or orig.id is null or orig.type<>'expense' or orig.refund_of_id is not null or t.amount_cents>orig.amount_cents))
 or exists(select 1 from transactions orig join (select refund_of_id,sum(amount_cents) total_refund from transactions where refund_of_id is not null group by refund_of_id) r on r.refund_of_id=orig.id where r.total_refund>orig.amount_cents)`).Scan(&bad)
	if e != nil {
		return e
	}
	if bad {
		return errs.Invalid()
	}
	return nil
}
