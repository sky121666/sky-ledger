package db

import (
	"context"
	"database/sql"
	"errors"
	"net/url"
	"os"
	"path/filepath"
	"strings"

	_ "github.com/jackc/pgx/v5/stdlib"
	_ "modernc.org/sqlite"
)

type DB struct {
	RW, RO *Conn
	driver string
	temp   string
}

func (d *DB) Driver() string { return d.driver }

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
	uri := (&url.URL{Scheme: "file", Path: filepath.ToSlash(path)}).String() + "?_pragma=busy_timeout(5000)&_pragma=foreign_keys(1)&_pragma=synchronous(NORMAL)&_pragma=temp_store(MEMORY)&_pragma=cache_size(-8000)"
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
	if err = d.RO.Ping(); err != nil {
		return nil, err
	}
	ready = true
	return d, nil
}

func migrateSQLite(tx *Tx) error {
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
 CREATE TABLE IF NOT EXISTS notification_channels(id INTEGER PRIMARY KEY AUTOINCREMENT,type TEXT NOT NULL CHECK(length(type)>0),name TEXT NOT NULL,enabled INTEGER NOT NULL DEFAULT 1,events TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(events)),schedule_hour INTEGER NOT NULL DEFAULT 9,config TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(config)),last_status TEXT DEFAULT '',last_error TEXT DEFAULT '',last_sent_at TEXT DEFAULT '',created_at TEXT NOT NULL,updated_at TEXT NOT NULL) STRICT;
 CREATE TABLE IF NOT EXISTS notification_logs(id INTEGER PRIMARY KEY AUTOINCREMENT,channel_id INTEGER REFERENCES notification_channels(id) ON DELETE CASCADE,channel_name TEXT NOT NULL,channel_type TEXT NOT NULL,event TEXT NOT NULL,title TEXT NOT NULL,status TEXT NOT NULL,error TEXT DEFAULT '',latency_ms INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL) STRICT;
 CREATE TABLE IF NOT EXISTS notification_jobs(id INTEGER PRIMARY KEY AUTOINCREMENT,event_key TEXT NOT NULL UNIQUE,event TEXT NOT NULL,title TEXT NOT NULL,body TEXT NOT NULL,attempts INTEGER NOT NULL DEFAULT 0,next_attempt_at TEXT NOT NULL,last_error TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL,updated_at TEXT NOT NULL) STRICT;
 CREATE TABLE IF NOT EXISTS webhook_tokens(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT NOT NULL,token_hash TEXT NOT NULL UNIQUE,token_preview TEXT NOT NULL,default_account_id INTEGER NOT NULL DEFAULT 0,enabled INTEGER NOT NULL DEFAULT 1,last_used_at TEXT DEFAULT '',use_count INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL) STRICT;
 CREATE INDEX IF NOT EXISTS notify_log_time ON notification_logs(created_at DESC,id DESC);
 CREATE INDEX IF NOT EXISTS notify_job_due ON notification_jobs(next_attempt_at,id);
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
	if e != nil {
		return e
	}
	if e = ensureProviderColumn(tx, "allow_data_upload", "INTEGER NOT NULL DEFAULT 0"); e != nil {
		return e
	}
	if e = ensureProviderColumn(tx, "allow_private_ip", "INTEGER NOT NULL DEFAULT 0"); e != nil {
		return e
	}
	if _, e = tx.Exec("pragma user_version=1"); e != nil {
		return e
	}
	var budgetIdxSQL string
	if e = tx.QueryRow("SELECT COALESCE((SELECT sql FROM sqlite_master WHERE type='index' AND name='budget_key'), '')").Scan(&budgetIdxSQL); e != nil {
		return e
	}
	if budgetIdxSQL == "" || strings.Contains(strings.ToLower(budgetIdxSQL), "ifnull") {
		if _, e = tx.Exec("DROP INDEX IF EXISTS budget_key; CREATE UNIQUE INDEX budget_key ON budgets(month,coalesce(category_id,0));"); e != nil {
			return e
		}
	}
	var createSQL string
	if e = tx.QueryRow("SELECT sql FROM sqlite_master WHERE type='table' AND name='notification_channels'").Scan(&createSQL); e != nil {
		return e
	}
	if strings.Contains(createSQL, "'wechat_mp'") {
		_, e = tx.Exec(`CREATE TEMP TABLE _tmp_nlogs AS SELECT id,channel_id,channel_name,channel_type,event,title,status,error,latency_ms,created_at FROM notification_logs;
DROP TABLE notification_logs;
CREATE TABLE notification_channels_new(id INTEGER PRIMARY KEY AUTOINCREMENT,type TEXT NOT NULL CHECK(length(type)>0),name TEXT NOT NULL,enabled INTEGER NOT NULL DEFAULT 1,events TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(events)),schedule_hour INTEGER NOT NULL DEFAULT 9,config TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(config)),last_status TEXT DEFAULT '',last_error TEXT DEFAULT '',last_sent_at TEXT DEFAULT '',created_at TEXT NOT NULL,updated_at TEXT NOT NULL) STRICT;
INSERT INTO notification_channels_new(id,type,name,enabled,events,schedule_hour,config,last_status,last_error,last_sent_at,created_at,updated_at) SELECT id,type,name,enabled,events,schedule_hour,config,last_status,last_error,last_sent_at,created_at,updated_at FROM notification_channels;
DROP TABLE notification_channels;
ALTER TABLE notification_channels_new RENAME TO notification_channels;
CREATE TABLE notification_logs(id INTEGER PRIMARY KEY AUTOINCREMENT,channel_id INTEGER REFERENCES notification_channels(id) ON DELETE CASCADE,channel_name TEXT NOT NULL,channel_type TEXT NOT NULL,event TEXT NOT NULL,title TEXT NOT NULL,status TEXT NOT NULL,error TEXT DEFAULT '',latency_ms INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL) STRICT;
CREATE INDEX IF NOT EXISTS notify_log_time ON notification_logs(created_at DESC,id DESC);
INSERT INTO notification_logs(id,channel_id,channel_name,channel_type,event,title,status,error,latency_ms,created_at) SELECT id,channel_id,channel_name,channel_type,event,title,status,error,latency_ms,created_at FROM _tmp_nlogs;
DROP TABLE _tmp_nlogs;`)
	}
	return e
}

func ensureProviderColumn(tx *Tx, name, definition string) error {
	rows, err := tx.Query("select name from pragma_table_info('providers') where name=?", name)
	if err != nil {
		return err
	}
	defer rows.Close()
	if rows.Next() {
		return rows.Err()
	}
	if _, err = tx.Exec("alter table providers add column " + name + " " + definition); err != nil {
		return err
	}
	return nil
}

// The driver's _txlock=immediate issues BEGIN IMMEDIATE on every RW connection.
func (d *DB) WithTx(ctx context.Context, fn func(*Tx) error) error {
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
