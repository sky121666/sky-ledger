package ledger

import (
	"encoding/json"
	"strings"
	"time"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

const Select = `select t.*,a.name account_name,coalesce(b.name,'') to_account_name,coalesce(k.name,'') category_name,coalesce(k.icon,'') category_icon from transactions t join accounts a on a.id=t.account_id left join accounts b on b.id=t.to_account_id left join categories k on k.id=t.category_id `
const Order = " order by t.occurred_on desc,t.id desc "

func get(q db.Query, id int64) (Transaction, error) {
	return db.One[Transaction](q, Select+"where t.id=?", id)
}

func getForUpdate(q db.Query, id int64) (Transaction, error) {
	if db.IsPostgres(q) {
		var locked int64
		if e := q.QueryRow("select id from transactions where id=? for update", id).Scan(&locked); e != nil {
			return Transaction{}, e
		}
	}
	return get(q, id)
}

func filter(c *httpx.C) (string, []any, error) {
	q := " where 1=1"
	var args []any
	contains := func(column string) string {
		return "instr(lower(" + column + "),lower(?))>0"
	}
	tagExpr := "exists(select 1 from json_each(t.tags) where value=?)"
	if db.IsPostgres(c.Q) {
		contains = func(column string) string {
			return "position(lower(?) in lower(" + column + "))>0"
		}
		tagExpr = "exists(select 1 from jsonb_array_elements_text(t.tags::jsonb) tag(value) where value=?)"
	}
	searchExpr := "(" + contains("t.remark") + " or exists(select 1 from categories c where c.id=t.category_id and " + contains("c.name") + ") or exists(select 1 from accounts a where (a.id=t.account_id or a.id=t.to_account_id) and " + contains("a.name") + "))"
	for k, cond := range map[string]string{"month": "t.occurred_on between ? and ?||'-99'", "start": "t.occurred_on>=?", "end": "t.occurred_on<=?", "type": "t.type=?", "account_id": "(t.account_id=? or t.to_account_id=?)", "category_id": "t.category_id=?", "tag": tagExpr, "q": searchExpr} {
		if v := c.Query(k); v != "" {
			var e error
			switch k {
			case "month":
				_, e = httpx.Date(v, "2006-01")
			case "start", "end":
				_, e = httpx.Date(v, time.DateOnly)
			case "account_id", "category_id":
				_, e = httpx.Positive(v)
			case "type":
				if !httpx.In(v, "income expense transfer") {
					e = errs.Invalid()
				}
			}
			if e != nil {
				return "", nil, e
			}
			q += " and " + cond
			for range strings.Count(cond, "?") {
				args = append(args, v)
			}
		}
	}
	return q, args, nil
}

func list(c *httpx.C) (any, error) {
	p, e := c.Page(30)
	if e != nil {
		return nil, e
	}
	q, args, e := filter(c)
	if e != nil {
		return nil, e
	}
	r := result{Page: p}
	e = c.Q.QueryRow("select count(*),coalesce(sum(amount_cents) filter(where type='income'),0),coalesce(sum(amount_cents) filter(where type='expense'),0) from transactions t"+q, args...).Scan(&r.Total, &r.IncomeCents, &r.ExpenseCents)
	if e != nil {
		return nil, e
	}
	r.Items, e = db.Select[Transaction](c.Q, Select+q+Order+" limit ? offset ?", append(args, p.Size, p.Offset())...)
	return r, e
}

func nextUpdatedAt(prev, nowStamp string) string {
	pt, e1 := time.Parse(time.RFC3339, prev)
	nt, e2 := time.Parse(time.RFC3339, nowStamp)
	if e1 == nil && e2 == nil && !nt.After(pt) {
		return pt.Add(time.Second).UTC().Format(time.RFC3339)
	}
	return nowStamp
}

func persist(c *httpx.C, id int64, b Input, suspectOfID *int64, oldUpdatedAt string) (Transaction, error) {
	tags, e := json.Marshal(b.Tags)
	if e != nil {
		return Transaction{}, e
	}
	stamp := c.Stamp()
	if id != 0 {
		stamp = nextUpdatedAt(oldUpdatedAt, stamp)
	}
	args := []any{b.Type, b.AmountCents, b.AccountID, b.ToAccountID, b.CategoryID, string(tags), b.OccurredOn, b.Remark, b.ClientKey, b.ExternalSource, b.ExternalRef, suspectOfID, stamp}
	if id == 0 {
		id, e = db.Insert(c.Q, "insert into transactions(type,amount_cents,account_id,to_account_id,category_id,tags,occurred_on,remark,client_key,external_source,external_ref,suspect_of_id,updated_at,created_at) values(?,?,?,?,?,?,?,?,?,?,?,?,?,?)", append(args, stamp)...)
	} else {
		_, e = c.Q.Exec("update transactions set type=?,amount_cents=?,account_id=?,to_account_id=?,category_id=?,tags=?,occurred_on=?,remark=?,client_key=?,external_source=?,external_ref=?,suspect_of_id=?,updated_at=? where id=?", append(args, id)...)
	}
	if e != nil {
		return Transaction{}, e
	}
	return get(c.Q, id)
}
