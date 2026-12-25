package httpx

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"regexp"
	"strings"

	"sky-ledger/internal/platform/errs"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5/pgconn"
	"modernc.org/sqlite"
)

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
