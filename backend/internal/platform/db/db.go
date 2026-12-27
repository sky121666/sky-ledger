package db

import (
	"context"
	"database/sql"
	"errors"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"

	"sky-ledger/internal/platform/crypto"

	_ "github.com/jackc/pgx/v5/stdlib"
	_ "modernc.org/sqlite"
)

type DB struct {
	RW, RO *Conn
	driver string
	temp   string
	vault  *crypto.Vault
}

func (d *DB) Driver() string { return d.driver }

func (d *DB) SetVault(v *crypto.Vault) {
	d.vault = v
	if d.RW != nil {
		d.RW.vault = v
	}
	if d.RO != nil {
		d.RO.vault = v
	}
}

func (d *DB) Vault() *crypto.Vault { return d.vault }

type Options struct {
	Driver string
	DSN    string
	Path   string
}

func (d *DB) Close() error {
	var e error
	if d.RO != nil {
		e = d.RO.Close()
	}
	if d.RW != nil {
		e = errors.Join(e, d.RW.Close())
	}
	if d.temp != "" {
		e = errors.Join(e, os.RemoveAll(d.temp))
	}
	return e
}

func Open(path string) (*DB, error) {
	return OpenWithOptions(Options{Driver: DriverSQLite, Path: path})
}

func OpenWithOptions(options Options) (*DB, error) {
	if options.Driver == "" {
		options.Driver = DriverSQLite
	}
	switch options.Driver {
	case DriverSQLite:
		return openSQLite(options.Path)
	case DriverPostgres:
		return openPostgres(options.DSN)
	default:
		return nil, errors.New("unsupported database driver: " + options.Driver)
	}
}

func openSQLite(path string) (*DB, error) {
	d := new(DB)
	d.driver = DriverSQLite
	var err error
	if path == ":memory:" || path == "" {
		d.temp, err = os.MkdirTemp("", "ledger-")
		if err != nil {
			return nil, err
		}
		path = filepath.Join(d.temp, "memory.db")
	}
	ready := false
	defer func() {
		if !ready {
			d.Close()
		}
	}()
	path, err = filepath.Abs(path)
	if err != nil {
		return nil, err
	}
	if err = os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		return nil, err
	}
	uri := sqliteFileURI(path, "_pragma=busy_timeout(5000)&_pragma=foreign_keys(1)&_pragma=synchronous(NORMAL)&_pragma=temp_store(MEMORY)&_pragma=cache_size(-2000)")
	rw, err := sql.Open("sqlite", uri+"&_pragma=journal_mode(WAL)&_txlock=immediate")
	if err != nil {
		return nil, err
	}
	d.RW = &Conn{DB: rw, driver: DriverSQLite}
	d.RW.SetMaxOpenConns(1)
	if err = d.WithTx(context.Background(), migrateSQLite); err != nil {
		return nil, err
	}
	ro, err := sql.Open("sqlite", uri+"&mode=ro&_pragma=query_only(1)")
	if err != nil {
		return nil, err
	}
	d.RO = &Conn{DB: ro, driver: DriverSQLite}
	d.RO.SetMaxOpenConns(4)
	d.RO.SetMaxIdleConns(4)
	d.RO.SetConnMaxIdleTime(2 * time.Minute)
	if err = d.RO.Ping(); err != nil {
		return nil, err
	}
	ready = true
	return d, nil
}

// OpenSQLiteReadOnly opens an existing SQLite file strictly read-only without running migrations.
func OpenSQLiteReadOnly(path string) (*DB, error) {
	abs, err := filepath.Abs(path)
	if err != nil {
		return nil, err
	}
	uri := sqliteFileURI(abs, "mode=ro&_pragma=query_only(1)&_pragma=busy_timeout(5000)&_pragma=foreign_keys(1)&_pragma=cache_size(-2000)")
	ro, err := sql.Open("sqlite", uri)
	if err != nil {
		return nil, err
	}
	ro.SetMaxOpenConns(4)
	ro.SetMaxIdleConns(4)
	ro.SetConnMaxIdleTime(2 * time.Minute)
	if err = ro.Ping(); err != nil {
		_ = ro.Close()
		return nil, err
	}
	return &DB{RO: &Conn{DB: ro, driver: DriverSQLite}, driver: DriverSQLite}, nil
}

func sqliteFileURI(absPath, query string) string {
	slashed := strings.ReplaceAll(filepath.ToSlash(absPath), "\\", "/")
	if !strings.HasPrefix(slashed, "/") {
		slashed = "/" + slashed
	}
	return (&url.URL{Scheme: "file", Path: slashed, RawQuery: query}).String()
}

func ensureProviderColumn(tx *Tx, name, definition string) error {
	return ensureSQLiteColumn(tx, "providers", name, definition)
}

// The driver's _txlock=immediate issues BEGIN IMMEDIATE on every RW connection.
func (d *DB) WithTx(ctx context.Context, fn func(*Tx) error) error {
	return d.WithTxOptions(ctx, nil, fn)
}

func (d *DB) WithTxOptions(ctx context.Context, opts *sql.TxOptions, fn func(*Tx) error) error {
	tx, e := d.RW.BeginTx(ctx, opts)
	if e != nil {
		return e
	}
	defer tx.Rollback()
	if e = fn(tx); e != nil {
		return e
	}
	return tx.Commit()
}
