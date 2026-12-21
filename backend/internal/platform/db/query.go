package db

import (
	"context"
	"database/sql"
	"fmt"
	"reflect"
	"strings"

	"sky-ledger/internal/platform/crypto"
	"sky-ledger/internal/platform/errs"
)

const (
	DriverSQLite   = "sqlite"
	DriverPostgres = "postgres"
)

// Conn and Tx keep SQL dialect handling at the database boundary. Business
// modules can continue using database/sql-style '?' placeholders.
type Conn struct {
	*sql.DB
	driver string
	vault  *crypto.Vault
}

type Tx struct {
	*sql.Tx
	driver string
	vault  *crypto.Vault
}

func (c *Conn) Driver() string       { return c.driver }
func (t *Tx) Driver() string         { return t.driver }
func (c *Conn) Vault() *crypto.Vault { return c.vault }
func (t *Tx) Vault() *crypto.Vault   { return t.vault }

func (c *Conn) BeginTx(ctx context.Context, opts *sql.TxOptions) (*Tx, error) {
	tx, err := c.DB.BeginTx(ctx, opts)
	if err != nil {
		return nil, err
	}
	return &Tx{Tx: tx, driver: c.driver, vault: c.vault}, nil
}

func (c *Conn) Exec(query string, args ...any) (sql.Result, error) {
	return c.DB.Exec(rebind(c.driver, query), bindArgs(c.driver, args)...)
}
func (c *Conn) ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error) {
	return c.DB.ExecContext(ctx, rebind(c.driver, query), bindArgs(c.driver, args)...)
}
func (c *Conn) Query(query string, args ...any) (*sql.Rows, error) {
	return c.DB.Query(rebind(c.driver, query), bindArgs(c.driver, args)...)
}
func (c *Conn) QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error) {
	return c.DB.QueryContext(ctx, rebind(c.driver, query), bindArgs(c.driver, args)...)
}
func (c *Conn) QueryRow(query string, args ...any) *sql.Row {
	return c.DB.QueryRow(rebind(c.driver, query), bindArgs(c.driver, args)...)
}
func (c *Conn) QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row {
	return c.DB.QueryRowContext(ctx, rebind(c.driver, query), bindArgs(c.driver, args)...)
}

func (t *Tx) Exec(query string, args ...any) (sql.Result, error) {
	return t.Tx.Exec(rebind(t.driver, query), bindArgs(t.driver, args)...)
}
func (t *Tx) ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error) {
	return t.Tx.ExecContext(ctx, rebind(t.driver, query), bindArgs(t.driver, args)...)
}
func (t *Tx) Query(query string, args ...any) (*sql.Rows, error) {
	return t.Tx.Query(rebind(t.driver, query), bindArgs(t.driver, args)...)
}
func (t *Tx) QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error) {
	return t.Tx.QueryContext(ctx, rebind(t.driver, query), bindArgs(t.driver, args)...)
}
func (t *Tx) QueryRow(query string, args ...any) *sql.Row {
	return t.Tx.QueryRow(rebind(t.driver, query), bindArgs(t.driver, args)...)
}
func (t *Tx) QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row {
	return t.Tx.QueryRowContext(ctx, rebind(t.driver, query), bindArgs(t.driver, args)...)
}

func bindArgs(driver string, args []any) []any {
	if driver != DriverPostgres {
		return args
	}
	out := make([]any, len(args))
	for i, arg := range args {
		switch v := arg.(type) {
		case bool:
			if v {
				out[i] = int64(1)
			} else {
				out[i] = int64(0)
			}
		default:
			out[i] = arg
		}
	}
	return out
}

func rebind(driver, query string) string {
	if driver != DriverPostgres || !strings.Contains(query, "?") {
		return query
	}
	var out strings.Builder
	out.Grow(len(query) + 8)
	placeholder := 1
	var single, double bool
	for i := 0; i < len(query); i++ {
		ch := query[i]
		switch ch {
		case '\'':
			if !double {
				if single && i+1 < len(query) && query[i+1] == '\'' {
					out.WriteString("''")
					i++
					continue
				}
				single = !single
			}
		case '"':
			if !single {
				double = !double
			}
		case '?':
			if !single && !double {
				out.WriteString(fmt.Sprintf("$%d", placeholder))
				placeholder++
				continue
			}
		}
		out.WriteByte(ch)
	}
	return out.String()
}

type Query interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
	Query(string, ...any) (*sql.Rows, error)
	QueryRow(string, ...any) *sql.Row
	Exec(string, ...any) (sql.Result, error)
}

// Select maps column names to JSON tags. SQL scans directly into typed fields,
// preserving int64 cents, nullable IDs and scanner implementations.
func Select[T any](q Query, stmt string, args ...any) ([]T, error) {
	rows, e := q.Query(stmt, args...)
	if e != nil {
		return nil, e
	}
	defer rows.Close()
	cols, e := rows.Columns()
	if e != nil {
		return nil, e
	}
	typ := reflect.TypeFor[T]()
	fields := map[string][]int{}
	for _, f := range reflect.VisibleFields(typ) {
		fields[strings.Split(f.Tag.Get("json"), ",")[0]] = f.Index
		if name := f.Tag.Get("db"); name != "" {
			fields[name] = f.Index
		}
	}
	dest := make([]any, len(cols))
	out := []T{}
	for rows.Next() {
		var item T
		v := reflect.ValueOf(&item).Elem()
		for i, col := range cols {
			idx, ok := fields[col]
			if !ok {
				return nil, errs.Internal("查询字段不匹配")
			}
			dest[i] = v.FieldByIndex(idx).Addr().Interface()
		}
		if e = rows.Scan(dest...); e != nil {
			return nil, e
		}
		out = append(out, item)
	}
	return out, rows.Err()
}

func One[T any](q Query, stmt string, args ...any) (T, error) {
	var zero T
	r, e := Select[T](q, stmt, args...)
	if e != nil {
		return zero, e
	}
	if len(r) == 0 {
		return zero, errs.NotFound("记录不存在")
	}
	return r[0], nil
}

func Insert(q Query, stmt string, args ...any) (int64, error) {
	if driverOf(q) == DriverPostgres {
		var id int64
		if e := q.QueryRow(stmt+" returning id", bindArgs(DriverPostgres, args)...).Scan(&id); e != nil {
			return 0, e
		}
		return id, nil
	}
	r, e := q.Exec(stmt, args...)
	if e != nil {
		return 0, e
	}
	return r.LastInsertId()
}

func driverOf(q Query) string {
	if d, ok := q.(interface{ Driver() string }); ok {
		return d.Driver()
	}
	return DriverSQLite
}

func IsPostgres(q Query) bool { return driverOf(q) == DriverPostgres }

// VaultOf returns the optional encryption vault attached to a Conn or Tx.
func VaultOf(q Query) *crypto.Vault {
	if v, ok := q.(interface{ Vault() *crypto.Vault }); ok {
		return v.Vault()
	}
	return nil
}
