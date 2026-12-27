package ledger

import (
	"encoding/json"
	"strconv"
	"strings"
	"time"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

const Select = `select t.*,a.name account_name,coalesce(b.name,'') to_account_name,coalesce(k.name,ok.name,'') category_name,coalesce(k.icon,ok.icon,'') category_icon,coalesce(k.color,ok.color,'') category_color,coalesce((select sum(r.amount_cents) from transactions r where r.refund_of_id=t.id),0) refunded_cents,(select count(*) from transaction_files f where f.transaction_id=t.id) file_count from transactions t join accounts a on a.id=t.account_id left join accounts b on b.id=t.to_account_id left join categories k on k.id=t.category_id left join transactions orig on orig.id=t.refund_of_id left join categories ok on ok.id=orig.category_id `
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
	tagVal := c.Query("tag")
	tagSafePre := tagVal != "" && !strings.ContainsAny(tagVal, "\"\\<>&")
	tagExpr := `(exists(select 1 from json_each(coalesce(nullif(t.tags,''),'[]')) tg where trim(tg.value,char(9,10,13,32))=?) or (t.type='income' and t.refund_of_id is not null and not exists(select 1 from json_each(coalesce(nullif(t.tags,''),'[]')) own where trim(own.value,char(9,10,13,32))<>'') and exists(select 1 from transactions orig join json_each(coalesce(nullif(orig.tags,''),'[]')) og where orig.id=t.refund_of_id and trim(og.value,char(9,10,13,32))=?)))`
	if db.IsPostgres(c.Q) {
		contains = func(column string) string {
			return "position(lower(?) in lower(" + column + "))>0"
		}
		if tagSafePre {
			tagExpr = `((position(? in t.tags)>0 and exists(select 1 from jsonb_array_elements_text(coalesce(nullif(t.tags,''),'[]')::jsonb) tg(value) where btrim(tg.value,E' \t\r\n')=?)) or (t.type='income' and t.refund_of_id is not null and (t.tags='[]' or t.tags='' or not exists(select 1 from jsonb_array_elements_text(coalesce(nullif(t.tags,''),'[]')::jsonb) own(value) where btrim(own.value,E' \t\r\n')<>'')) and exists(select 1 from transactions orig where orig.id=t.refund_of_id and position(? in orig.tags)>0 and exists(select 1 from jsonb_array_elements_text(coalesce(nullif(orig.tags,''),'[]')::jsonb) og(value) where btrim(og.value,E' \t\r\n')=?))))`
		} else {
			tagExpr = `(exists(select 1 from jsonb_array_elements_text(coalesce(nullif(t.tags,''),'[]')::jsonb) tg(value) where btrim(tg.value,E' \t\r\n')=?) or (t.type='income' and t.refund_of_id is not null and (t.tags='[]' or t.tags='' or not exists(select 1 from jsonb_array_elements_text(coalesce(nullif(t.tags,''),'[]')::jsonb) own(value) where btrim(own.value,E' \t\r\n')<>'')) and exists(select 1 from transactions orig where orig.id=t.refund_of_id and exists(select 1 from jsonb_array_elements_text(coalesce(nullif(orig.tags,''),'[]')::jsonb) og(value) where btrim(og.value,E' \t\r\n')=?))))`
		}
	}
	searchExpr := "(" + contains("t.remark") + " or t.category_id in (select c.id from categories c where " + contains("c.name") + ") or (t.refund_of_id is not null and exists(select 1 from transactions orig join categories ok on ok.id=orig.category_id where orig.id=t.refund_of_id and " + contains("ok.name") + ")) or t.account_id in (select a.id from accounts a where " + contains("a.name") + ") or t.to_account_id in (select a.id from accounts a where " + contains("a.name") + "))"
	catExpr := "(t.category_id=? or exists(select 1 from transactions orig where orig.id=t.refund_of_id and orig.category_id=?))"
	for k, cond := range map[string]string{"month": "t.occurred_on between ? and ?||'-99'", "start": "t.occurred_on>=?", "end": "t.occurred_on<=?", "type": "t.type=?", "account_id": "(t.account_id=? or t.to_account_id=?)", "category_id": catExpr, "tag": tagExpr, "q": searchExpr} {
		if v := c.Query(k); v != "" {
			var e error
			switch k {
			case "month":
				_, e = httpx.Date(v, "2006-01")
			case "start", "end":
				_, e = httpx.Date(v, time.DateOnly)
			case "account_id", "category_id":
				if k == "category_id" && v == "0" {
					cond = "(t.type<>'transfer' and ((t.refund_of_id is null and t.category_id is null) or (t.refund_of_id is not null and exists(select 1 from transactions orig where orig.id=t.refund_of_id and orig.category_id is null))))"
				} else {
					_, e = httpx.Positive(v)
				}
			case "type":
				if v == "expense" && c.Query("category_id") == "0" {
					cond = "(t.type=? or (t.type='income' and t.refund_of_id is not null))"
				}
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
	var minVal, maxVal int64
	hasMin, hasMax := false, false
	if raw := strings.TrimSpace(c.Query("min_amount_cents")); raw != "" {
		n, e := strconv.ParseInt(raw, 10, 64)
		if e != nil || n < 0 {
			return "", nil, errs.Invalid()
		}
		minVal, hasMin = n, true
		q += " and t.amount_cents>=?"
		args = append(args, n)
	}
	if raw := strings.TrimSpace(c.Query("max_amount_cents")); raw != "" {
		n, e := strconv.ParseInt(raw, 10, 64)
		if e != nil || n < 0 {
			return "", nil, errs.Invalid()
		}
		maxVal, hasMax = n, true
		q += " and t.amount_cents<=?"
		args = append(args, n)
	}
	if hasMin && hasMax && minVal > maxVal {
		return "", nil, errs.BadRequest("最小金额不能大于最大金额")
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
	e = c.Q.QueryRow("select count(*),coalesce(sum(t.amount_cents) filter(where t.type='income' and t.exclude_from_stats=0 and t.refund_of_id is null),0),coalesce(sum(case when t.type='expense' and t.exclude_from_stats=0 then t.amount_cents when t.type='income' and t.refund_of_id is not null and t.exclude_from_stats=0 then -t.amount_cents else 0 end),0) from transactions t"+q, args...).Scan(&r.Total, &r.IncomeCents, &r.ExpenseCents)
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
	old, err := get(c.Q, id)
	if err != nil {
		return Transaction{}, err
	}
	if old.UpdatedAt != oldUpdatedAt {
		return Transaction{}, errs.Conflict("交易已变化，请刷新后再试")
	}
	return persistVersion(c, &old, b, suspectOfID, nil)
}

func persistVersion(c *httpx.C, old *Transaction, b Input, suspectOfID *int64, target *Transaction) (Transaction, error) {
	if old != nil {
		if e := guardLedgerChange(c, *old, &b); e != nil {
			return Transaction{}, e
		}
	}
	tags, e := json.Marshal(b.Tags)
	if e != nil {
		return Transaction{}, e
	}
	stamp := c.Stamp()
	var id int64
	action := "create"
	if old != nil {
		id, action = old.ID, "update"
		stamp = nextUpdatedAt(old.UpdatedAt, stamp)
		if target != nil {
			action = "rollback"
		}
	} else if target != nil {
		id, action = target.ID, "restore"
		stamp = nextUpdatedAt(target.UpdatedAt, stamp)
	}
	excl := int64(0)
	if b.ExcludeFromStats {
		excl = 1
	}
	args := []any{b.Type, b.AmountCents, b.AccountID, b.ToAccountID, b.CategoryID, string(tags), b.OccurredOn, b.Remark, b.ClientKey, b.ExternalSource, b.ExternalRef, excl, b.RefundOfID, suspectOfID, stamp}
	const insert = "insert into transactions(type,amount_cents,account_id,to_account_id,category_id,tags,occurred_on,remark,client_key,external_source,external_ref,exclude_from_stats,refund_of_id,suspect_of_id,updated_at,created_at"
	if id == 0 {
		id, e = db.Insert(c.Q, insert+") values(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", append(args, stamp)...)
	} else if old == nil {
		_, e = c.Q.Exec(insert+",id) values(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", append(args, target.CreatedAt, id)...)
	} else {
		_, e = c.Q.Exec("update transactions set type=?,amount_cents=?,account_id=?,to_account_id=?,category_id=?,tags=?,occurred_on=?,remark=?,client_key=?,external_source=?,external_ref=?,exclude_from_stats=?,refund_of_id=?,suspect_of_id=?,updated_at=? where id=?", append(args, id)...)
	}
	if e != nil {
		return Transaction{}, e
	}
	next, e := get(c.Q, id)
	if e != nil {
		return Transaction{}, e
	}
	if e = sweepHistory(c); e != nil {
		return Transaction{}, e
	}
	return next, ledgerWritten(c, old, next, action)
}
