package httpx

import (
	"database/sql"
	"encoding/json"
	"github.com/gin-gonic/gin"
	"io"
	"log"
	"net/http"
	"strconv"
	"strings"
	"time"
)

type M = map[string]any
type C struct {
	*gin.Context
	T          *sql.Tx
	B          M
	StatusCode int
	Now        time.Time
}
type Handler func(*C) any
type API struct {
	*gin.RouterGroup
	DB    *sql.DB
	Check func(*C) bool
}
type failure struct {
	Status  int
	Message string
}

func Fail(code int, msg string) { panic(failure{code, msg}) }
func Require(ok bool) {
	if !ok {
		Fail(400, "请求参数无效")
	}
}
func Check(e error) {
	if e != nil {
		if strings.Contains(e.Error(), "constraint failed") {
			Fail(409, "数据冲突，请检查关联记录或归档")
		}
		panic(e)
	}
}
func Error(g *gin.Context, n int, msg string) {
	g.AbortWithStatusJSON(n, M{"error": M{"code": strconv.Itoa(n), "message": msg}})
}
func (a API) Route(method, path string, h Handler) {
	a.Handle(method, path, func(g *gin.Context) {
		defer func() {
			if v := recover(); v != nil {
				if f, ok := v.(failure); ok {
					Error(g, f.Status, f.Message)
				} else {
					log.Printf("internal error %T", v)
					Error(g, 500, "服务器错误")
				}
			}
		}()
		b := M{}
		if method != "GET" && g.Request.ContentLength != 0 {
			d := json.NewDecoder(http.MaxBytesReader(g.Writer, g.Request.Body, 128<<20))
			d.UseNumber()
			Require(d.Decode(&b) == nil && b != nil && d.Decode(new(any)) == io.EOF)
		}
		t, e := a.DB.BeginTx(g.Request.Context(), nil)
		Check(e)
		defer t.Rollback()
		c := &C{g, t, b, 200, time.Now()}
		if a.Check != nil && !a.Check(c) {
			Fail(401, "请先登录")
		}
		out := h(c)
		c.Finish()
		if out != nil {
			g.JSON(c.StatusCode, out)
		}
	})
}
func (c *C) Exec(q string, args ...any) sql.Result { r, e := c.T.Exec(q, args...); Check(e); return r }
func (c *C) Rows(q string, args ...any) []M {
	r, e := c.T.Query(q, args...)
	Check(e)
	defer r.Close()
	cols, e := r.Columns()
	Check(e)
	out := []M{}
	for r.Next() {
		v := make([]any, len(cols))
		p := make([]any, len(cols))
		for i := range v {
			p[i] = &v[i]
		}
		Check(r.Scan(p...))
		m := M{}
		for i, k := range cols {
			m[k] = v[i]
			if strings.HasPrefix(k, "is_") || k == "needs_restock" {
				m[k] = v[i] == int64(1)
			}
		}
		out = append(out, m)
	}
	Check(r.Err())
	return out
}
func (c *C) One(q string, args ...any) M {
	rows := c.Rows(q, args...)
	if len(rows) == 0 {
		Fail(404, "记录不存在")
	}
	return rows[0]
}
func (c *C) GetRow(table string, id int64) M { return c.One("SELECT * FROM "+table+" WHERE id=?", id) }
func (c *C) ID() int64                       { return Positive(c.Param("id")) }
func Positive(s string) int64 {
	n, e := strconv.ParseInt(s, 10, 64)
	Require(e == nil && n > 0)
	return n
}
func OK() M         { return M{"ok": true} }
func Items(v any) M { return M{"items": v} }
func (c *C) Remove(table string) any {
	r := c.Exec("DELETE FROM "+table+" WHERE id=?", c.ID())
	n, e := r.RowsAffected()
	Check(e)
	if n == 0 {
		Fail(404, "记录不存在")
	}
	return OK()
}
func (a API) DeleteRow(path, table string) {
	a.Route("DELETE", path+"/:id", func(c *C) any { return c.Remove(table) })
}
func Str(v any) string {
	if v == nil {
		return ""
	}
	s, ok := v.(string)
	Require(ok)
	return s
}
func Num(v any) int64 {
	switch x := v.(type) {
	case int64:
		return x
	case int:
		return int64(x)
	case json.Number:
		n, e := x.Int64()
		Require(e == nil)
		return n
	}
	Fail(400, "需要整数")
	return 0
}
func In(s, choices string) bool {
	return strings.Contains(" "+choices+" ", " "+s+" ") && s != "" && !strings.Contains(s, " ")
}
func JSON(v any) string { b, e := json.Marshal(v); Check(e); return string(b) }
func Decode(s string) M {
	var m M
	d := json.NewDecoder(strings.NewReader(s))
	d.UseNumber()
	Require(d.Decode(&m) == nil && m != nil)
	return m
}
func Date(s, layout string) time.Time { t, e := time.Parse(layout, s); Require(e == nil); return t }
func (c *C) Today() string            { return c.Now.Format(time.DateOnly) }
func (c *C) Month() string            { s := c.DefaultQuery("month", c.Today()[:7]); Date(s, "2006-01"); return s }
func (c *C) Stamp() string            { return c.Now.UTC().Format(time.RFC3339) }
func (c *C) Page(size int) (M, int64, int64) {
	p := Positive(c.DefaultQuery("page", "1"))
	s := Positive(c.DefaultQuery("page_size", strconv.Itoa(size)))
	Require(s <= 10000 && p <= 1e12)
	return M{"page": p, "page_size": s}, s, (p - 1) * s
}
func (c *C) Finish() {
	if c.T != nil {
		Check(c.T.Commit())
		c.T = nil
	}
}
