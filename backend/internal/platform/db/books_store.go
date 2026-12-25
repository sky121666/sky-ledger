package db

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/stdlib"
)

var bookIdentifier = regexp.MustCompile(`^[a-f0-9]{32}$`)

// BookPostgresSchema returns a validated SQL identifier. Do not append the
// primary schema to a book's search_path, even for migration queries.
func BookPostgresSchema(id string) (string, error) {
	if !bookIdentifier.MatchString(id) {
		return "", errors.New("invalid book identifier")
	}
	return "ledger_book_" + id, nil
}

func sqliteBookPath(ctx context.Context, root *DB, id string) (string, error) {
	if root.Driver() != DriverSQLite || !bookIdentifier.MatchString(id) {
		return "", errors.New("invalid SQLite book")
	}
	var path string
	if err := root.RO.QueryRowContext(ctx, "select file from pragma_database_list where name='main'").Scan(&path); err != nil {
		return "", err
	}
	if !filepath.IsAbs(path) {
		return "", errors.New("primary SQLite path is not absolute")
	}
	return filepath.Join(path+".books", id+".db"), nil
}

// OpenSQLiteBookReadOnly is for offline full-store migrations. Never create a
// missing file or apply DDL to the source.
func OpenSQLiteBookReadOnly(ctx context.Context, root *DB, id string) (*DB, error) {
	path, err := sqliteBookPath(ctx, root, id)
	if err != nil {
		return nil, err
	}
	if err = existingBookFile(path); err != nil {
		return nil, err
	}
	return OpenSQLiteReadOnly(path)
}

func existingBookFile(path string) error {
	info, err := os.Lstat(path)
	if err != nil {
		return err
	}
	if !info.Mode().IsRegular() || info.Size() == 0 {
		return errors.New("invalid SQLite book file")
	}
	return nil
}

func openSQLiteBook(ctx context.Context, root *DB, id string, create bool) (*DB, error) {
	path, err := sqliteBookPath(ctx, root, id)
	if err != nil {
		return nil, err
	}
	if create {
		if err = os.MkdirAll(filepath.Dir(path), 0700); err != nil {
			return nil, err
		}
		file, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
		if err != nil {
			return nil, err
		}
		if err = file.Close(); err != nil {
			return nil, err
		}
	} else if err = existingBookFile(path); err != nil {
		return nil, err
	}
	return Open(path)
}

// OpenBook owns new pools for a single child store, never mutating the root.
// Creation is exclusive. Existing stores may be migrated, never recreated.
func OpenBook(ctx context.Context, root *DB, id string, create bool) (*DB, error) {
	return openBookWithMode(ctx, root, id, create, false)
}

// OpenBookFast reopens an already-verified secondary store after LRU eviction,
// skipping redundant PostgreSQL migration checks while still pinning search_path.
func OpenBookFast(ctx context.Context, root *DB, id string) (*DB, error) {
	return openBookWithMode(ctx, root, id, false, true)
}

func openBookWithMode(ctx context.Context, root *DB, id string, create, fast bool) (*DB, error) {
	var d *DB
	var err error
	switch root.Driver() {
	case DriverSQLite:
		d, err = openSQLiteBook(ctx, root, id, create)
	case DriverPostgres:
		d, err = openPostgresBook(ctx, root, id, create, fast)
	default:
		err = errors.New("unsupported book database driver")
	}
	if err != nil {
		return nil, err
	}
	d.SetVault(root.Vault())
	return d, nil
}

// Clone pgx's parsed connection configuration, retaining TLS and connection
// parameters even when the primary store was not opened from an environment DSN.
func postgresBookConfig(ctx context.Context, root *DB) (*pgx.ConnConfig, error) {
	conn, err := root.RO.Conn(ctx)
	if err != nil {
		return nil, err
	}
	defer conn.Close()
	var cfg *pgx.ConnConfig
	err = conn.Raw(func(driverConn any) error {
		pg, ok := driverConn.(*stdlib.Conn)
		if !ok {
			return errors.New("unsupported PostgreSQL connector")
		}
		cfg = pg.Conn().Config()
		return nil
	})
	return cfg, err
}

func openPostgresBook(ctx context.Context, root *DB, id string, create, fast bool) (*DB, error) {
	schema, err := BookPostgresSchema(id)
	if err != nil {
		return nil, err
	}
	cfg, err := postgresBookConfig(ctx, root)
	if err != nil {
		return nil, err
	}
	cfg.RuntimeParams["search_path"] = schema
	cfg.RuntimeParams["jit"] = "off"
	pool := func() *Conn {
		// Pin every physical connection, including replacements after reconnect.
		s := stdlib.OpenDB(*cfg, stdlib.OptionAfterConnect(func(ctx context.Context, conn *pgx.Conn) error {
			_, e := conn.Exec(ctx, "SET search_path TO "+schema)
			return e
		}))
		s.SetMaxOpenConns(4)
		s.SetMaxIdleConns(1)
		s.SetConnMaxIdleTime(time.Minute)
		s.SetConnMaxLifetime(30 * time.Minute)
		return &Conn{DB: s, driver: DriverPostgres}
	}
	d := &DB{driver: DriverPostgres, RW: pool(), RO: pool()}
	if fast && !create {
		return d, nil
	}
	err = d.WithTx(ctx, func(tx *Tx) error {
		if create {
			if _, e := tx.Exec("CREATE SCHEMA " + schema); e != nil {
				return e
			}
		}
		var current string
		if e := tx.QueryRow("select coalesce(current_schema(),'')").Scan(&current); e != nil {
			return e
		}
		if current != schema {
			return errors.New("book schema unavailable")
		}
		return migratePostgres(tx)
	})
	if err != nil {
		_ = d.Close()
		return nil, err
	}
	return d, nil
}
