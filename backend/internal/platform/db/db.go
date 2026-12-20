package db

import (
	"context"
	"database/sql"
	"errors"
	"net/url"
	"os"
	"path/filepath"

	_ "modernc.org/sqlite"
)

type DB struct {
	RW, RO *sql.DB
	temp   string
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
	d := new(DB)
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
	uri := (&url.URL{Scheme: "file", Path: filepath.ToSlash(path)}).String() + "?_pragma=busy_timeout(5000)&_pragma=foreign_keys(1)&_pragma=synchronous(NORMAL)&_pragma=temp_store(MEMORY)&_pragma=cache_size(-8000)"
	d.RW, err = sql.Open("sqlite", uri+"&_pragma=journal_mode(WAL)&_txlock=immediate")
	if err != nil {
		return nil, err
	}
	d.RW.SetMaxOpenConns(1)
	if err = d.WithTx(context.Background(), migrate); err != nil {
		return nil, err
	}
	d.RO, err = sql.Open("sqlite", uri+"&mode=ro&_pragma=query_only(1)")
	if err != nil {
		return nil, err
	}
	d.RO.SetMaxOpenConns(4)
	d.RO.SetMaxIdleConns(4)
	if err = d.RO.Ping(); err != nil {
		return nil, err
	}
	ready = true
	return d, nil
}

func migrate(tx *sql.Tx) error {
	var version int
	if e := tx.QueryRow("pragma user_version").Scan(&version); e != nil {
		return e
	}
	if version > 1 {
		return os.ErrInvalid
	}
	if version == 0 {
		if _, e := tx.Exec(schema); e != nil {
			return e
		}
	}
	_, e := tx.Exec(`CREATE TABLE IF NOT EXISTS inventory_images(item_id INTEGER PRIMARY KEY REFERENCES inventory_items(id) ON DELETE CASCADE,mime_type TEXT NOT NULL,sha256 TEXT NOT NULL,data BLOB NOT NULL,updated_at TEXT NOT NULL) STRICT;
 CREATE TABLE IF NOT EXISTS notification_channels(id INTEGER PRIMARY KEY AUTOINCREMENT,type TEXT NOT NULL CHECK(type IN ('wecom','dingtalk','email','wechat_mp')),name TEXT NOT NULL,enabled INTEGER NOT NULL DEFAULT 1,events TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(events)),schedule_hour INTEGER NOT NULL DEFAULT 9,config TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(config)),last_status TEXT DEFAULT '',last_error TEXT DEFAULT '',last_sent_at TEXT DEFAULT '',created_at TEXT NOT NULL,updated_at TEXT NOT NULL) STRICT;
 CREATE TABLE IF NOT EXISTS notification_logs(id INTEGER PRIMARY KEY AUTOINCREMENT,channel_id INTEGER REFERENCES notification_channels(id) ON DELETE CASCADE,channel_name TEXT NOT NULL,channel_type TEXT NOT NULL,event TEXT NOT NULL,title TEXT NOT NULL,status TEXT NOT NULL,error TEXT DEFAULT '',latency_ms INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL) STRICT;
 CREATE INDEX IF NOT EXISTS notify_log_time ON notification_logs(created_at DESC,id DESC);
 CREATE INDEX IF NOT EXISTS plan_due ON plans(status,next_due_date);
 CREATE INDEX IF NOT EXISTS active_batch ON batches(item_id,expires_on) WHERE quantity>0 AND expires_on<>'';
 CREATE INDEX IF NOT EXISTS restock ON inventory_items(snoozed_until) WHERE needs_restock=1;
 CREATE INDEX IF NOT EXISTS account_preview ON accounts(is_archived,sort_order,id);
 CREATE INDEX IF NOT EXISTS account_totals ON accounts(is_archived,type,balance_cents);
 CREATE INDEX IF NOT EXISTS tx_account ON transactions(account_id,occurred_on);
 CREATE INDEX IF NOT EXISTS tx_category ON transactions(category_id,occurred_on);
 CREATE INDEX IF NOT EXISTS tx_type_date ON transactions(type,occurred_on);
 CREATE INDEX IF NOT EXISTS batch_item ON batches(item_id,id);
 CREATE INDEX IF NOT EXISTS record_lending ON records(lending_id,id);`)
	return e
}

// The driver's _txlock=immediate issues BEGIN IMMEDIATE on every RW connection.
func (d *DB) WithTx(ctx context.Context, fn func(*sql.Tx) error) error {
	tx, e := d.RW.BeginTx(ctx, nil)
	if e != nil {
		return e
	}
	defer tx.Rollback()
	if e = fn(tx); e != nil {
		return e
	}
	return tx.Commit()
}
