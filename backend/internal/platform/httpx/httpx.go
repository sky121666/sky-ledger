package httpx

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"regexp"
	"strings"
	"time"

	"sky-ledger/internal/platform/auth"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5/pgconn"
	"modernc.org/sqlite"
)

type C struct {
	*gin.Context
	Q           db.Query
	DB          *db.DB
	BookID      string
	BeforeRun   func(*C, []byte) error
	Now         time.Time
	ID          int64
	StatusCode  int
	Limit       int64
	afterCommit []func()
}

func (c *C) OnCommit(fn func()) {
	if fn != nil {
		c.afterCommit = append(c.afterCommit, fn)
	}
}

type Handler func(*C) (any, error)
type API struct {
	*gin.RouterGroup
	DB           *db.DB
	Check        func(*gin.Context, db.Query) error
	Scope        func(*C) error
	limit        int64
	readOnly     bool
	snapshotWhen func([]byte) bool
}

func BindJSON[T any](c *gin.Context, maxBytes int64) (T, error) {
	var body *T
	var zero T
	if maxBytes <= 0 {
		maxBytes = 1 << 20
	}
	d := json.NewDecoder(http.MaxBytesReader(c.Writer, c.Request.Body, maxBytes))
	d.UseNumber()
	d.DisallowUnknownFields()
	e := d.Decode(&body)
	if e == nil && body != nil {
		e = d.Decode(new(any))
		if e == io.EOF {
			return *body, nil
		}
	}
	var large *http.MaxBytesError
	if errors.As(e, &large) {
		return zero, &errs.AppError{Status: 413, Code: "413", Message: "请求体过大"}
	}
	return zero, errs.Invalid()
}

func Bind[T any](c *C) (T, error)                 { return BindJSON[T](c.Context, c.Limit) }
func WriteJSON(c *gin.Context, status int, v any) { c.JSON(status, v) }
var secretLogPattern = regexp.MustCompile(`(?i)(bearer\s+[^\s,;]+|(?:sk-|sky_wh_|mb_|enc:v1:)[^\s"',;]+|(?:password|secret|token|api_key|apikey|authorization)\s*[:=]\s*[^\s"',;]+)`)

func redactLogText(raw string) string {
	s := strings.Join(strings.Fields(raw), " ")
	s = secretLogPattern.ReplaceAllString(s, "[REDACTED]")
	if r := []rune(s); len(r) > 256 {
		return string(r[:256]) + "..."
	}
	return s
}

func logServerError(c *gin.Context, kind string, v any) {
	method, path := "", ""
	if c != nil && c.Request != nil {
		method = c.Request.Method
		path = c.FullPath()
		if path == "" && c.Request.URL != nil {
			path = c.Request.URL.Path
		}
	}
	log.Printf("http %s error %s %s (%T): %s", kind, method, path, v, redactLogText(fmt.Sprint(v)))
}

// Recovery catches unexpected panics, logs a redacted diagnostic, and writes
// the standard 500 JSON contract envelope when no response has been committed.
func Recovery() gin.HandlerFunc {
	return func(c *gin.Context) {
		defer func() {
			if rec := recover(); rec != nil {
				if rec == http.ErrAbortHandler {
					c.Abort()
					return
				}
				logServerError(c, "panic", rec)
				if !c.Writer.Written() {
					WriteError(c, errs.Internal("服务器错误"))
				} else {
					c.Abort()
				}
			}
		}()
		c.Next()
	}
}

func WriteError(c *gin.Context, e error) {
	var a *errs.AppError
	var s *sqlite.Error
	var p *pgconn.PgError
	switch {
	case errors.As(e, &a):
	case errors.Is(e, sql.ErrNoRows):
		a = &errs.AppError{Status: 404, Code: "404", Message: "记录不存在"}
	case errors.As(e, &s) && s.Code()&255 == 19:
		a = &errs.AppError{Status: 409, Code: "409", Message: "数据冲突，请检查关联记录或归档"}
	case errors.As(e, &p) && (p.Code == "23505" || p.Code == "23503" || p.Code == "23514"):
		a = &errs.AppError{Status: 409, Code: "409", Message: "数据冲突，请检查关联记录或归档"}
	default:
		logServerError(c, "internal", e)
		a = &errs.AppError{Status: 500, Code: "500", Message: "服务器错误"}
	}
	c.Abort()
	WriteJSON(c, a.Status, gin.H{"error": gin.H{"code": a.Code, "message": a.Message}})
}

func (a API) ReadOnly() API         { a.readOnly = true; return a }
func (a API) WithLimit(n int64) API { a.limit = n; return a }

// SnapshotWhen selects isolation at BEGIN, before session or membership queries.
// Previews that simulate writes in a savepoint still need a writable transaction.
func (a API) SnapshotWhen(fn func([]byte) bool) API {
	a.snapshotWhen = fn
	return a
}

// Write runs a prepared handler inside the normal short write transaction.
type Write func(Handler) (any, error)

// PrepareWrite runs preflight against the read pool with no open transaction.
// The handler can return a replay directly or call write once. The latter
// rechecks authorization after waiting for the writer and before mutation.
func (a API) PrepareWrite(path string, prepare func(*C, Write) (any, error)) {
	a.route("POST", path, nil, prepare)
}

func (a API) Route(method, path string, h Handler) {
	a.route(method, path, h, nil)
}

func (a API) route(method, path string, h Handler, prepare func(*C, Write) (any, error)) {
	a.Handle(method, path, func(g *gin.Context) {
		c := &C{Context: g, DB: a.DB, BookID: "main", Now: time.Now(), StatusCode: 200, Limit: 1 << 20}
		if a.Check != nil {
			if e := a.Check(g, a.DB.RO); e != nil {
				WriteError(g, e)
				return
			}
		}
		if a.Scope != nil {
			if e := a.Scope(c); e != nil {
				WriteError(g, e)
				return
			}
		}
		if s, ok := g.Params.Get("id"); ok {
			id, e := Positive(s)
			if e != nil {
				WriteError(g, e)
				return
			}
			c.ID = id
		}
		if a.limit > 0 {
			c.Limit = a.limit
		}
		if g.Request.ContentLength > c.Limit {
			WriteError(g, &errs.AppError{Status: 413, Code: "413", Message: "请求体过大"})
			return
		}
		// Read the bounded body before acquiring the sole writer connection.
		var raw []byte
		if method != "GET" && g.Request.ContentLength != 0 {
			var err error
			raw, err = io.ReadAll(http.MaxBytesReader(g.Writer, g.Request.Body, c.Limit))
			if err != nil {
				var tooLarge *http.MaxBytesError
				if errors.As(err, &tooLarge) {
					WriteError(g, &errs.AppError{Status: 413, Code: "413", Message: "请求体过大"})
				} else {
					WriteError(g, errs.Invalid())
				}
				return
			}
			g.Request.Body = io.NopCloser(bytes.NewReader(raw))
			g.Request.ContentLength = int64(len(raw))
		}
		var out any
		var e error
		run := func(q db.Query, action Handler) (any, error) {
			c.Q = q
			// Identity always lives in the original database. Revalidate after
			// reading the body and waiting for the selected book's writer.
			identity := q
			if c.DB != a.DB {
				identity = a.DB.RO
			}
			if err := auth.Recheck(g, identity); err != nil {
				return nil, err
			}
			if c.BeforeRun != nil {
				if err := c.BeforeRun(c, raw); err != nil {
					return nil, err
				}
			}
			return action(c)
		}
		ctx := g.Request.Context()
		write := func(action Handler) (any, error) {
			var opts *sql.TxOptions
			if c.DB.Driver() == db.DriverPostgres && a.snapshotWhen != nil && a.snapshotWhen(raw) {
				opts = &sql.TxOptions{Isolation: sql.LevelRepeatableRead}
			}
			var result any
			err := c.DB.WithTxOptions(ctx, opts, func(tx *db.Tx) error {
				var err error
				result, err = run(tx, action)
				return err
			})
			return result, err
		}
		switch {
		case method == "GET":
			var tx *db.Tx
			opts := &sql.TxOptions{ReadOnly: true}
			if c.DB.Driver() == db.DriverPostgres {
				opts.Isolation = sql.LevelRepeatableRead
			}
			tx, e = c.DB.RO.BeginTx(ctx, opts)
			if e == nil {
				defer tx.Rollback()
				out, e = run(tx, h)
			}
		case prepare != nil:
			out, e = run(c.DB.RO, func(c *C) (any, error) { return prepare(c, write) })
		case a.readOnly:
			out, e = run(c.DB.RO, h)
		default:
			out, e = write(h)
		}
		if e != nil {
			WriteError(g, e)
			return
		}
		for _, fn := range c.afterCommit {
			fn()
		}
		if out != nil {
			WriteJSON(g, c.StatusCode, out)
		}
	})
}

func (a API) Writes(path string, h Handler) {
	a.Route("POST", path, func(c *C) (any, error) { c.StatusCode = 201; return h(c) })
	a.Route("PUT", path+"/:id", h)
}

func OK() (any, error)                         { return gin.H{"ok": true}, nil }
func Items[T any](v []T, e error) (any, error) { return gin.H{"items": v}, e }
func (c *C) Remove(table string) (any, error) {
	r, e := c.Q.Exec("delete from "+table+" where id=?", c.ID)
	if e != nil {
		return nil, e
	}
	n, e := r.RowsAffected()
	if e != nil {
		return nil, e
	}
	if n == 0 {
		return nil, errs.NotFound("记录不存在")
	}
	return OK()
}

func (a API) DeleteRow(path, table string) {
	a.Route("DELETE", path+"/:id", func(c *C) (any, error) { return c.Remove(table) })
}
