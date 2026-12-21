package httpx

import (
	"encoding/json"
	"strconv"
	"strings"
	"time"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
)

func Positive(s string) (int64, error) {
	n, e := strconv.ParseInt(s, 10, 64)
	if e != nil || n <= 0 {
		return 0, errs.Invalid()
	}
	return n, nil
}

func In(s, choices string) bool {
	return s != "" && !strings.Contains(s, " ") && strings.Contains(" "+choices+" ", " "+s+" ")
}

func Date(s, layout string) (time.Time, error) {
	t, e := time.Parse(layout, s)
	if e != nil || t.Format(layout) != s {
		return t, errs.Invalid()
	}
	return t, nil
}

func (c *C) Today() string { return c.Now.Format(time.DateOnly) }
func (c *C) Stamp() string { return c.Now.UTC().Format(time.RFC3339) }
func (c *C) Month() (string, error) {
	s := c.DefaultQuery("month", c.Today()[:7])
	_, e := Date(s, "2006-01")
	return s, e
}

type Page struct {
	Number int64 `json:"page"`
	Size   int64 `json:"page_size"`
	Total  int64 `json:"total"`
}

func (p Page) Offset() int64 { return (p.Number - 1) * p.Size }
func (c *C) Page(size int) (Page, error) {
	p, e := Positive(c.DefaultQuery("page", "1"))
	s, err := Positive(c.DefaultQuery("page_size", strconv.Itoa(size)))
	if e != nil || err != nil || s > 10000 || p > 1e12 {
		return Page{}, errs.Invalid()
	}
	return Page{Number: p, Size: s}, nil
}

// Patch keeps omitted fields distinct from explicit zero and null on partial edits.
type Patch map[string]json.RawMessage

func (p Patch) Set(key string, v any) error {
	raw, e := json.Marshal(v)
	if e == nil {
		p[key] = raw
	}
	return e
}

func (p Patch) Decode(key string, v any) error {
	if json.Unmarshal(p[key], v) != nil {
		return errs.Invalid()
	}
	return nil
}

func (p Patch) Save(q db.Query, table string, id int64, fields string) (int64, error) {
	var cols, sets []string
	var args []any
	for _, k := range strings.Fields(fields) {
		raw, ok := p[k]
		if !ok {
			continue
		}
		var v any
		switch {
		case string(raw) == "null":
			if !strings.HasSuffix(k, "_id") {
				return 0, errs.Invalid()
			}
		case strings.HasSuffix(k, "_id") || strings.HasSuffix(k, "_cents") || In(k, "id due_day paid_periods total_periods sort_order"):
			var n int64
			if json.Unmarshal(raw, &n) != nil {
				return 0, errs.Invalid()
			}
			v = n
		case strings.HasPrefix(k, "is_") || k == "needs_restock" || In(k, "allow_data_upload allow_private_ip exclude_from_stats"):
			var b bool
			if json.Unmarshal(raw, &b) != nil {
				return 0, errs.Invalid()
			}
			v = b
		case k == "quantity":
			var n float64
			if json.Unmarshal(raw, &n) != nil {
				return 0, errs.Invalid()
			}
			v = n
		default:
			var s string
			if json.Unmarshal(raw, &s) != nil {
				return 0, errs.Invalid()
			}
			v = s
		}
		cols = append(cols, k)
		sets = append(sets, k+"=?")
		args = append(args, v)
	}
	if len(cols) == 0 {
		return 0, errs.Invalid()
	}
	if id == 0 {
		return db.Insert(q, "insert into "+table+"("+strings.Join(cols, ",")+") values("+strings.Repeat("?,", len(cols)-1)+"?)", args...)
	}
	r, e := q.Exec("update "+table+" set "+strings.Join(sets, ",")+" where id=?", append(args, id)...)
	if e != nil {
		return 0, e
	}
	n, e := r.RowsAffected()
	if e != nil {
		return 0, e
	}
	if n == 0 {
		return 0, errs.NotFound("记录不存在")
	}
	return id, nil
}
