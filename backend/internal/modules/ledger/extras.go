package ledger

import (
	"encoding/csv"
	"encoding/json"
	"fmt"
	. "personal-ledger/internal/platform/httpx"
	"strconv"
	"strings"
)

func filter(c *C) (string, []any) {
	q := " where 1=1"
	args := []any{}
	for k, cond := range map[string]string{"month": "substr(t.occurred_on,1,7)=?", "start": "t.occurred_on>=?", "end": "t.occurred_on<=?", "type": "t.type=?", "account_id": "(t.account_id=? or t.to_account_id=?)", "category_id": "t.category_id=?", "tag": "exists(select 1 from json_each(t.tags) where value=?)", "q": "instr(lower(t.remark),lower(?))>0"} {
		if v := c.Query(k); v != "" {
			q += " and " + cond
			for range strings.Count(cond, "?") {
				args = append(args, v)
			}
		}
	}
	return q, args
}
func list(c *C) any {
	m, size, off := c.Page(30)
	q, args := filter(c)
	for k, v := range c.One("select count(*) total,coalesce(sum(amount_cents) filter(where type='income'),0) income_cents,coalesce(sum(amount_cents) filter(where type='expense'),0) expense_cents from transactions t"+q, args...) {
		m[k] = v
	}
	rows := c.Rows(Select+q+Order+" limit ? offset ?", append(args, size, off)...)
	for _, r := range rows {
		hydrate(r)
	}
	m["items"] = rows
	return m
}
func exportCSV(c *C) any {
	q, args := filter(c)
	var s strings.Builder
	w := csv.NewWriter(&s)
	keys := strings.Fields("occurred_on type amount_cents account_id to_account_id category_id remark tags")
	Check(w.Write(keys))
	for _, m := range c.Rows(Select+q+Order, args...) {
		line := make([]string, len(keys))
		for i, k := range keys {
			if m[k] != nil {
				line[i] = fmt.Sprint(m[k])
			}
		}
		Check(w.Write(line))
	}
	w.Flush()
	Check(w.Error())
	c.Header("Content-Disposition", "attachment; filename=transactions.csv")
	c.Data(200, "text/csv; charset=utf-8", []byte(s.String()))
	return nil
}
func importLine(c *C, keys, line []string) (ok bool) {
	c.Exec("savepoint line")
	defer func() {
		if v := recover(); v != nil {
			c.Exec("rollback to line")
			c.Exec("release line")
			return
		}
		c.Exec("release line")
	}()
	b := M{"account_id": c.B["default_account_id"]}
	for i, k := range keys {
		v := line[i]
		if v == "" {
			continue
		}
		switch k {
		case "tags":
			var tags []string
			Require(json.Unmarshal([]byte(v), &tags) == nil)
			b[k] = tags
		case "amount_cents", "account_id", "category_id", "to_account_id":
			b[k] = Positive(v)
		default:
			b[k] = v
		}
	}
	Write(c, 0, b)
	return true
}
func extras(a API) {
	a.Route("GET", "/transactions/export/csv", exportCSV)
	a.Route("POST", "/transactions/import/csv", func(c *C) any {
		rows, e := csv.NewReader(strings.NewReader(strings.TrimPrefix(Str(c.B["csv_content"]), "\ufeff"))).ReadAll()
		Require(e == nil && len(rows) > 0)
		errs := []string{}
		for i, row := range rows[1:] {
			if !importLine(c, rows[0], row) {
				errs = append(errs, "无效行 "+strconv.Itoa(i+2))
			}
		}
		return M{"errors": errs, "skipped": len(errs), "imported": len(rows) - 1 - len(errs)}
	})
	for table, action := range map[string]string{"templates": "apply", "recurring": "execute"} {
		path := "/" + table
		a.Route("GET", path, func(c *C) any {
			rows := c.Rows("select * from " + table)
			for i, r := range rows {
				rows[i] = Decode(Str(r["body"]))
				rows[i]["id"] = r["id"]
			}
			return Items(rows)
		})
		a.Route("POST", path, func(c *C) any {
			c.StatusCode = 201
			c.B["id"] = c.Save(table, 0, M{"body": JSON(c.B)}, "body")
			return c.B
		})
		a.Route("POST", path+"/:id/"+action, func(c *C) any {
			b := Decode(Str(c.GetRow(table, c.ID())["body"]))
			b["occurred_on"] = c.Today()
			for k, v := range c.B {
				b[k] = v
			}
			return Write(c, 0, b)
		})
		a.DeleteRow(path, table)
	}
}
