package db

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"
)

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
	rw, err := sql.Open("pgx", dsn)
	if err != nil {
		return nil, err
	}
	d.RW = &Conn{DB: rw, driver: DriverPostgres}
	d.RW.SetMaxOpenConns(16)
	d.RW.SetMaxIdleConns(8)
	d.RW.SetConnMaxLifetime(30 * time.Minute)
	d.RW.SetConnMaxIdleTime(5 * time.Minute)
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err = d.RW.PingContext(ctx); err != nil {
		return nil, err
	}
	if err = d.WithTx(ctx, migratePostgres); err != nil {
		return nil, fmt.Errorf("postgres migration: %w", err)
	}
	ro, err := sql.Open("pgx", dsn)
	if err != nil {
		return nil, err
	}
	d.RO = &Conn{DB: ro, driver: DriverPostgres}
	d.RO.SetMaxOpenConns(16)
	d.RO.SetMaxIdleConns(8)
	d.RO.SetConnMaxLifetime(30 * time.Minute)
	d.RO.SetConnMaxIdleTime(5 * time.Minute)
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
	ro, err := sql.Open("pgx", dsn)
	if err != nil {
		return nil, err
	}
	d := &DB{RO: &Conn{DB: ro, driver: DriverPostgres}, driver: DriverPostgres}
	d.RO.SetMaxOpenConns(4)
	d.RO.SetMaxIdleConns(2)
	d.RO.SetConnMaxLifetime(30 * time.Minute)
	d.RO.SetConnMaxIdleTime(5 * time.Minute)
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err = d.RO.PingContext(ctx); err != nil {
		_ = d.Close()
		return nil, err
	}
	return d, nil
}
