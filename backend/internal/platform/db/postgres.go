package db

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/stdlib"
)

func openPostgresPool(dsn string, maxOpen, maxIdle int) (*Conn, error) {
	cfg, err := pgx.ParseConfig(dsn)
	if err != nil {
		return nil, err
	}
	// Disable LLVM JIT for interactive OLTP queries so sub-100ms queries never spend 400-700ms compiling.
	if cfg.RuntimeParams == nil {
		cfg.RuntimeParams = map[string]string{}
	}
	cfg.RuntimeParams["jit"] = "off"
	s := stdlib.OpenDB(*cfg)
	s.SetMaxOpenConns(maxOpen)
	s.SetMaxIdleConns(maxIdle)
	s.SetConnMaxLifetime(30 * time.Minute)
	s.SetConnMaxIdleTime(5 * time.Minute)
	return &Conn{DB: s, driver: DriverPostgres}, nil
}

func openPostgres(dsn string) (*DB, error) {
	if dsn == "" {
		return nil, errors.New("LEDGER_DB_DSN is required for postgres")
	}
	d := &DB{driver: DriverPostgres}
	ready := false
	defer func() {
		if !ready {
			_ = d.Close()
		}
	}()
	rw, err := openPostgresPool(dsn, 16, 8)
	if err != nil {
		return nil, err
	}
	d.RW = rw
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err = d.RW.PingContext(ctx); err != nil {
		return nil, err
	}
	if err = d.WithTx(ctx, migratePostgres); err != nil {
		return nil, fmt.Errorf("postgres migration: %w", err)
	}
	ro, err := openPostgresPool(dsn, 16, 8)
	if err != nil {
		return nil, err
	}
	d.RO = ro
	if err = d.RO.PingContext(ctx); err != nil {
		return nil, err
	}
	ready = true
	return d, nil
}

// OpenPostgresReadOnly connects and pings PostgreSQL without running any schema migrations or DDL.
func OpenPostgresReadOnly(dsn string) (*DB, error) {
	if dsn == "" {
		return nil, errors.New("LEDGER_DB_DSN is required for postgres")
	}
	ro, err := openPostgresPool(dsn, 4, 2)
	if err != nil {
		return nil, err
	}
	d := &DB{RO: ro, driver: DriverPostgres}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err = d.RO.PingContext(ctx); err != nil {
		_ = d.Close()
		return nil, err
	}
	return d, nil
}
