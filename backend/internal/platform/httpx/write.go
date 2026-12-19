package httpx

import (
	"encoding/json"
	"strings"
)

// Table and field lists are supplied by handlers, never by the request.
func (c *C) Save(table string, id int64, b M, fields string) int64 {
	cols, sets, args := []string{}, []string{}, []any{}
	for _, k := range strings.Fields(fields) {
		v, ok := b[k]
		if !ok {
			continue
		}
		if v != nil {
			switch {
			case strings.HasSuffix(k, "_id"), strings.HasSuffix(k, "_cents"), In(k, "id due_day paid_periods total_periods sort_order"):
				v = Num(v)
			case strings.HasPrefix(k, "is_") || k == "needs_restock":
				_, ok = v.(bool)
				Require(ok)
			case k == "quantity":
				if x, ok := v.(json.Number); ok {
					f, e := x.Float64()
					Require(e == nil)
					v = f
				} else {
					_, ok := v.(float64)
					Require(ok)
				}
			default:
				v = Str(v)
			}
		} else {
			Require(strings.HasSuffix(k, "_id"))
		}
		cols = append(cols, k)
		sets = append(sets, k+"=?")
		args = append(args, v)
	}
	Require(len(cols) > 0)
	if id > 0 {
		c.GetRow(table, id)
		c.Exec("UPDATE "+table+" SET "+strings.Join(sets, ",")+" WHERE id=?", append(args, id)...)
		return id
	}
	r := c.Exec("INSERT INTO "+table+"("+strings.Join(cols, ",")+") VALUES("+strings.Repeat("?,", len(cols)-1)+"?)", args...)
	n, e := r.LastInsertId()
	Check(e)
	return n
}
func (c *C) WriteID() int64 {
	if c.Request.Method == "POST" {
		c.StatusCode = 201
		return 0
	}
	return c.ID()
}
func (a API) Writes(path string, h Handler) { a.Route("POST", path, h); a.Route("PUT", path+"/:id", h) }
