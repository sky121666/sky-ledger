package db

import "fmt"

// PostgreSQL keeps the application's 0/1 flags and text JSON representation
// compatible with the existing Go scanners and SQLite export format.
const schemaPostgres = `
CREATE TABLE IF NOT EXISTS users(id BIGINT PRIMARY KEY CHECK(id=1),username TEXT NOT NULL,display_name TEXT NOT NULL,password TEXT NOT NULL,created_at TEXT NOT NULL,epoch BIGINT DEFAULT 0);
CREATE TABLE IF NOT EXISTS preferences(id BIGINT PRIMARY KEY CHECK(id=1),body TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS accounts(id BIGSERIAL PRIMARY KEY,name TEXT NOT NULL,type TEXT NOT NULL CHECK(type IN ('bank','cash','loan','credit','wallet','investment','other')),icon TEXT DEFAULT '',initial_balance_cents BIGINT NOT NULL DEFAULT 0,balance_cents BIGINT NOT NULL DEFAULT 0,credit_limit_cents BIGINT DEFAULT 0,note TEXT DEFAULT '',is_archived INTEGER DEFAULT 0,sort_order INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS categories(id BIGSERIAL PRIMARY KEY,name TEXT NOT NULL,type TEXT NOT NULL CHECK(type IN ('expense','income')),icon TEXT DEFAULT '',sort_order INTEGER DEFAULT 0,is_default INTEGER DEFAULT 0,UNIQUE(type,name));
CREATE TABLE IF NOT EXISTS tags(id BIGSERIAL PRIMARY KEY,name TEXT NOT NULL UNIQUE);
CREATE TABLE IF NOT EXISTS transactions(id BIGSERIAL PRIMARY KEY,type TEXT NOT NULL CHECK(type IN ('income','expense','transfer')),amount_cents BIGINT NOT NULL CHECK(amount_cents>0),account_id BIGINT NOT NULL REFERENCES accounts,to_account_id BIGINT REFERENCES accounts,category_id BIGINT REFERENCES categories,tags TEXT NOT NULL DEFAULT '[]',occurred_on TEXT NOT NULL,remark TEXT DEFAULT '',created_at TEXT NOT NULL,updated_at TEXT NOT NULL,CHECK((type='transfer')=(to_account_id IS NOT NULL)),CHECK(account_id<>to_account_id));
CREATE INDEX IF NOT EXISTS tx_date ON transactions(occurred_on,id);
CREATE TABLE IF NOT EXISTS requests(id BIGSERIAL PRIMARY KEY,key TEXT UNIQUE NOT NULL,response TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS account_logs(id BIGSERIAL PRIMARY KEY,account_id BIGINT NOT NULL REFERENCES accounts ON DELETE CASCADE,transaction_id BIGINT,type TEXT NOT NULL,delta_cents BIGINT NOT NULL,occurred_on TEXT NOT NULL,remark TEXT DEFAULT '',category_name TEXT DEFAULT '',category_icon TEXT DEFAULT '',created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS log_date ON account_logs(account_id,occurred_on,id);
CREATE TABLE IF NOT EXISTS templates(id BIGSERIAL PRIMARY KEY,body TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS recurring(id BIGSERIAL PRIMARY KEY,body TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS budgets(id BIGSERIAL PRIMARY KEY,month TEXT NOT NULL,category_id BIGINT REFERENCES categories ON DELETE CASCADE,limit_cents BIGINT NOT NULL CHECK(limit_cents>=0));
CREATE UNIQUE INDEX IF NOT EXISTS budget_key ON budgets(month,coalesce(category_id,0));
CREATE TABLE IF NOT EXISTS plans(id BIGSERIAL PRIMARY KEY,name TEXT NOT NULL,account_id BIGINT REFERENCES accounts,total_cents BIGINT NOT NULL,remaining_cents BIGINT NOT NULL CHECK(remaining_cents BETWEEN 0 AND total_cents),installment_cents BIGINT NOT NULL,total_periods INTEGER DEFAULT 1,paid_periods INTEGER DEFAULT 0,due_day INTEGER DEFAULT 1,next_due_date TEXT DEFAULT '',status TEXT DEFAULT 'active',note TEXT DEFAULT '');
CREATE TABLE IF NOT EXISTS lendings(id BIGSERIAL PRIMARY KEY,direction TEXT NOT NULL CHECK(direction IN ('lent','borrowed')),counterparty TEXT NOT NULL,principal_cents BIGINT NOT NULL,remaining_cents BIGINT NOT NULL CHECK(remaining_cents BETWEEN 0 AND principal_cents),due_date TEXT DEFAULT '',status TEXT DEFAULT 'open',note TEXT DEFAULT '');
CREATE TABLE IF NOT EXISTS records(id BIGSERIAL PRIMARY KEY,lending_id BIGINT REFERENCES lendings ON DELETE CASCADE,amount_cents BIGINT NOT NULL,account_id BIGINT REFERENCES accounts,occurred_on TEXT NOT NULL,remark TEXT DEFAULT '');
CREATE TABLE IF NOT EXISTS inventory_items(id BIGSERIAL PRIMARY KEY,name TEXT NOT NULL,category TEXT DEFAULT '',is_medicine INTEGER DEFAULT 0,barcode TEXT DEFAULT '',unit TEXT DEFAULT '',needs_restock INTEGER DEFAULT 0,snoozed_until TEXT DEFAULT '',note TEXT DEFAULT '');
CREATE TABLE IF NOT EXISTS inventory_images(item_id BIGINT PRIMARY KEY REFERENCES inventory_items(id) ON DELETE CASCADE,mime_type TEXT NOT NULL,sha256 TEXT NOT NULL,data BYTEA NOT NULL,updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS batches(id BIGSERIAL PRIMARY KEY,item_id BIGINT NOT NULL REFERENCES inventory_items ON DELETE CASCADE,quantity DOUBLE PRECISION NOT NULL CHECK(quantity>=0),unit TEXT DEFAULT '',opened_on TEXT DEFAULT '',expires_on TEXT DEFAULT '',location TEXT DEFAULT '',note TEXT DEFAULT '');
CREATE TABLE IF NOT EXISTS providers(id BIGSERIAL PRIMARY KEY,name TEXT NOT NULL,base_url TEXT NOT NULL,model TEXT NOT NULL,api_key TEXT DEFAULT '',is_default INTEGER DEFAULT 0,allow_data_upload INTEGER NOT NULL DEFAULT 0,allow_private_ip INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS notification_channels(id BIGSERIAL PRIMARY KEY,type TEXT NOT NULL CHECK(length(type)>0),name TEXT NOT NULL,enabled INTEGER NOT NULL DEFAULT 1,events TEXT NOT NULL DEFAULT '[]',schedule_hour INTEGER NOT NULL DEFAULT 9,config TEXT NOT NULL DEFAULT '{}',last_status TEXT DEFAULT '',last_error TEXT DEFAULT '',last_sent_at TEXT DEFAULT '',created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS notification_logs(id BIGSERIAL PRIMARY KEY,channel_id BIGINT REFERENCES notification_channels(id) ON DELETE CASCADE,channel_name TEXT NOT NULL,channel_type TEXT NOT NULL,event TEXT NOT NULL,title TEXT NOT NULL,status TEXT NOT NULL,error TEXT DEFAULT '',latency_ms BIGINT NOT NULL DEFAULT 0,created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS notification_jobs(id BIGSERIAL PRIMARY KEY,event_key TEXT NOT NULL UNIQUE,event TEXT NOT NULL,title TEXT NOT NULL,body TEXT NOT NULL,attempts INTEGER NOT NULL DEFAULT 0,next_attempt_at TEXT NOT NULL,last_error TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS webhook_tokens(id BIGSERIAL PRIMARY KEY,name TEXT NOT NULL,token_hash TEXT NOT NULL UNIQUE,token_preview TEXT NOT NULL,default_account_id BIGINT NOT NULL DEFAULT 0,enabled INTEGER NOT NULL DEFAULT 1,last_used_at TEXT DEFAULT '',use_count BIGINT NOT NULL DEFAULT 0,created_at TEXT NOT NULL);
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
CREATE INDEX IF NOT EXISTS record_lending ON records(lending_id,id);`

func migratePostgres(tx *Tx) error {
	if _, err := tx.Exec(schemaPostgres); err != nil {
		return err
	}
	if _, err := tx.Exec(`CREATE TABLE IF NOT EXISTS ledger_schema_meta(version INTEGER NOT NULL);`); err != nil {
		return err
	}
	var version int
	if err := tx.QueryRow(`SELECT COALESCE(MAX(version),0) FROM ledger_schema_meta`).Scan(&version); err != nil {
		return err
	}
	if version > 1 {
		return fmt.Errorf("unsupported PostgreSQL schema version %d", version)
	}
	if version == 0 {
		_, err := tx.Exec(`INSERT INTO ledger_schema_meta(version) VALUES(1)`)
		return err
	}
	return nil
}
