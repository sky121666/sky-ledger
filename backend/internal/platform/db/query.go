package db

import (
	"context"
	"database/sql"
	"reflect"
	"strings"

	"sky-ledger/internal/platform/errs"
)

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
	r, e := q.Exec(stmt, args...)
	if e != nil {
		return 0, e
	}
	return r.LastInsertId()
}
