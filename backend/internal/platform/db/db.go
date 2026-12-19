package db

import (
	"database/sql"
	_ "modernc.org/sqlite"
	"os"
	"path/filepath"
)

func Open(path string) (*sql.DB, error) {
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		return nil, err
	}
	d, e := sql.Open("sqlite", path+"?_pragma=foreign_keys(1)&_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)")
	if e != nil {
		return nil, e
	}
	d.SetMaxOpenConns(1)
	tx, e := d.Begin()
	if e != nil {
		return nil, e
	}
	defer tx.Rollback()
	var version int
	if e = tx.QueryRow("pragma user_version").Scan(&version); e != nil {
		return nil, e
	}
	if version > 1 {
		return nil, os.ErrInvalid
	}
	if version == 0 {
		if _, e = tx.Exec(schema); e != nil {
			return nil, e
		}
	}
	return d, tx.Commit()
}

const schema = `
CREATE TABLE users(id INTEGER PRIMARY KEY CHECK(id=1),username TEXT NOT NULL,display_name TEXT NOT NULL,password TEXT NOT NULL,created_at TEXT NOT NULL,epoch INTEGER DEFAULT 0) STRICT;
CREATE TABLE preferences(id INTEGER PRIMARY KEY CHECK(id=1),body TEXT NOT NULL CHECK(json_valid(body))) STRICT;
CREATE TABLE accounts(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT NOT NULL,type TEXT NOT NULL CHECK(type IN ('bank','cash','loan','credit','wallet','investment','other')),icon TEXT DEFAULT '',initial_balance_cents INTEGER NOT NULL DEFAULT 0,balance_cents INTEGER NOT NULL DEFAULT 0,credit_limit_cents INTEGER DEFAULT 0,note TEXT DEFAULT '',is_archived INTEGER DEFAULT 0,sort_order INTEGER DEFAULT 0) STRICT;
CREATE TABLE categories(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT NOT NULL,type TEXT NOT NULL CHECK(type IN ('expense','income')),icon TEXT DEFAULT '',sort_order INTEGER DEFAULT 0,is_default INTEGER DEFAULT 0,UNIQUE(type,name)) STRICT;
CREATE TABLE tags(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT NOT NULL UNIQUE) STRICT;
CREATE TABLE transactions(id INTEGER PRIMARY KEY AUTOINCREMENT,type TEXT NOT NULL CHECK(type IN ('income','expense','transfer')),amount_cents INTEGER NOT NULL CHECK(amount_cents>0),account_id INTEGER NOT NULL REFERENCES accounts,to_account_id INTEGER REFERENCES accounts,category_id INTEGER REFERENCES categories,tags TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(tags)),occurred_on TEXT NOT NULL,remark TEXT DEFAULT '',created_at TEXT NOT NULL,updated_at TEXT NOT NULL,CHECK((type='transfer')=(to_account_id IS NOT NULL)),CHECK(account_id<>to_account_id)) STRICT;
CREATE INDEX tx_date ON transactions(occurred_on,id);
CREATE TABLE requests(id INTEGER PRIMARY KEY,key TEXT UNIQUE NOT NULL,response TEXT NOT NULL CHECK(json_valid(response))) STRICT;
CREATE TABLE account_logs(id INTEGER PRIMARY KEY AUTOINCREMENT,account_id INTEGER NOT NULL REFERENCES accounts ON DELETE CASCADE,transaction_id INTEGER,type TEXT NOT NULL,delta_cents INTEGER NOT NULL,occurred_on TEXT NOT NULL,remark TEXT DEFAULT '',category_name TEXT DEFAULT '',category_icon TEXT DEFAULT '',created_at TEXT NOT NULL) STRICT;
CREATE INDEX log_date ON account_logs(account_id,occurred_on,id);
CREATE TABLE templates(id INTEGER PRIMARY KEY AUTOINCREMENT,body TEXT NOT NULL CHECK(json_valid(body))) STRICT;
CREATE TABLE recurring(id INTEGER PRIMARY KEY AUTOINCREMENT,body TEXT NOT NULL CHECK(json_valid(body))) STRICT;
CREATE TABLE budgets(id INTEGER PRIMARY KEY AUTOINCREMENT,month TEXT NOT NULL,category_id INTEGER REFERENCES categories ON DELETE CASCADE,limit_cents INTEGER NOT NULL CHECK(limit_cents>=0)) STRICT;
CREATE UNIQUE INDEX budget_key ON budgets(month,ifnull(category_id,0));
CREATE TABLE plans(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT NOT NULL,account_id INTEGER REFERENCES accounts,total_cents INTEGER NOT NULL,remaining_cents INTEGER NOT NULL CHECK(remaining_cents BETWEEN 0 AND total_cents),installment_cents INTEGER NOT NULL,total_periods INTEGER DEFAULT 1,paid_periods INTEGER DEFAULT 0,due_day INTEGER DEFAULT 1,next_due_date TEXT DEFAULT '',status TEXT DEFAULT 'active',note TEXT DEFAULT '') STRICT;
CREATE TABLE lendings(id INTEGER PRIMARY KEY AUTOINCREMENT,direction TEXT NOT NULL CHECK(direction IN ('lent','borrowed')),counterparty TEXT NOT NULL,principal_cents INTEGER NOT NULL,remaining_cents INTEGER NOT NULL CHECK(remaining_cents BETWEEN 0 AND principal_cents),due_date TEXT DEFAULT '',status TEXT DEFAULT 'open',note TEXT DEFAULT '') STRICT;
CREATE TABLE records(id INTEGER PRIMARY KEY AUTOINCREMENT,lending_id INTEGER REFERENCES lendings ON DELETE CASCADE,amount_cents INTEGER NOT NULL,account_id INTEGER REFERENCES accounts,occurred_on TEXT NOT NULL,remark TEXT DEFAULT '') STRICT;
CREATE TABLE inventory_items(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT NOT NULL,category TEXT DEFAULT '',is_medicine INTEGER DEFAULT 0,barcode TEXT DEFAULT '',unit TEXT DEFAULT '',needs_restock INTEGER DEFAULT 0,snoozed_until TEXT DEFAULT '',note TEXT DEFAULT '') STRICT;
CREATE TABLE batches(id INTEGER PRIMARY KEY AUTOINCREMENT,item_id INTEGER NOT NULL REFERENCES inventory_items ON DELETE CASCADE,quantity REAL NOT NULL CHECK(quantity>=0),unit TEXT DEFAULT '',opened_on TEXT DEFAULT '',expires_on TEXT DEFAULT '',location TEXT DEFAULT '',note TEXT DEFAULT '') STRICT;
CREATE TABLE providers(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT NOT NULL,base_url TEXT NOT NULL,model TEXT NOT NULL,api_key TEXT DEFAULT '',is_default INTEGER DEFAULT 0) STRICT;
PRAGMA user_version=1;`
