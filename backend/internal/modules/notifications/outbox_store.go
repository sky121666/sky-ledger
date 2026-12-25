package notifications

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"time"

	"sky-ledger/internal/platform/db"
)

const (
	maxJobAttempts = 8
	jobLease       = 90 * time.Second
)

var errLeaseLost = errors.New("notification job lease lost")

type notificationJob struct {
	ID          int64
	EventKey    string
	Event       string
	Title       string
	Body        string
	Attempts    int
	NextAttempt string
	UpdatedAt   string
}

// Persist only subscribed events. A fresh expense can invalidate an in-flight
// check, never an in-flight send. The old check then fails the ownership test.
func putJob(q db.Query, now time.Time, job notificationJob) (bool, error) {
	stamp := now.UTC().Format(time.RFC3339)
	if job.NextAttempt == "" {
		job.NextAttempt = stamp
	}
	want := job.Event
	if want == budgetCheck {
		want = "budget_alert"
	}
	first, second, _ := strings.Cut(want, "|")
	keyExpr := "?"
	events := "json_each(c.events) as subscribed"
	if db.IsPostgres(q) {
		events = "jsonb_array_elements_text(c.events::jsonb) as subscribed(value)"
		// Different PG transactions can touch month scopes in opposite order.
		// Coalesce checks only within the outer transaction to avoid cycles
		// on the unique index. Delivery keys remain stable across writers.
		if job.Event == budgetCheck {
			keyExpr = "?::text || ':' || pg_current_xact_id()::text"
		}
	}
	result, err := q.Exec(`insert into notification_jobs(event_key,event,title,body,next_attempt_at,created_at,updated_at)
		select `+keyExpr+`,?,?,?,?,?,? where exists(select 1 from notification_channels c
			where c.enabled=1 and exists(select 1 from `+events+` where subscribed.value in (?,?)))
		on conflict (event_key) do update set
			event=excluded.event, title=excluded.title,
			body=case when notification_jobs.status='pending' then notification_jobs.body || ? || excluded.body else excluded.body end,
			status='pending', attempts=0, last_error='', next_attempt_at=excluded.next_attempt_at,
			created_at=excluded.created_at, updated_at=excluded.updated_at
		where notification_jobs.status='dead'
			or (notification_jobs.status='processing' and excluded.event='budget_check')
			or (notification_jobs.status='pending' and notification_jobs.attempts=0 and excluded.event='daily_summary|liability_due')`,
		job.EventKey, job.Event, job.Title, job.Body, job.NextAttempt, stamp, stamp, first, second, "\n")
	if err != nil {
		return false, err
	}
	n, err := result.RowsAffected()
	return n != 0, err
}

const dueJobs = `from notification_jobs where status in ('pending','processing')
	and attempts<? and next_attempt_at<=?`

// One row per claim, so network time for earlier work cannot consume another
// job's lease. SQLite uses BEGIN IMMEDIATE; PG skips rows locked by a peer.
func claimJob(ctx context.Context, d *db.DB) (notificationJob, error) {
	var job notificationJob
	// This hint avoids a write transaction every second for each idle book.
	// The atomic UPDATE below is authoritative, even after a positive hint.
	var due bool
	if err := d.RO.QueryRowContext(ctx, "select exists(select 1 "+dueJobs+")", maxJobAttempts, time.Now().UTC().Format(time.RFC3339)).Scan(&due); err != nil {
		return job, err
	}
	if !due {
		return job, sql.ErrNoRows
	}
	err := d.WithTx(ctx, func(tx *db.Tx) error {
		choose := "select id " + dueJobs + " order by next_attempt_at,id limit 1"
		if db.IsPostgres(tx) {
			choose += " for update skip locked"
		}
		now := time.Now().UTC()
		return tx.QueryRowContext(ctx, `update notification_jobs set status='processing', updated_at=?, next_attempt_at=?
			where id=(`+choose+`) returning id,event_key,event,title,body,attempts,updated_at`,
			now.Format(time.RFC3339Nano), now.Add(jobLease).Format(time.RFC3339), maxJobAttempts, now.Format(time.RFC3339)).
			Scan(&job.ID, &job.EventKey, &job.Event, &job.Title, &job.Body, &job.Attempts, &job.UpdatedAt)
	})
	return job, err
}

const ownsJob = " where id=? and status='processing' and updated_at=? and next_attempt_at>?"

func checked(result sql.Result, err error) error {
	if err != nil {
		return err
	}
	n, err := result.RowsAffected()
	if err == nil && n != 1 {
		return errLeaseLost
	}
	return err
}

func renewJob(ctx context.Context, d *db.DB, job notificationJob, now time.Time) error {
	return checked(d.RW.ExecContext(ctx, "update notification_jobs set next_attempt_at=?"+ownsJob,
		now.Add(jobLease).Format(time.RFC3339), job.ID, job.UpdatedAt, now.Format(time.RFC3339)))
}

func completeJob(tx *db.Tx, job notificationJob, cause error) error {
	now := time.Now().UTC()
	stamp := now.Format(time.RFC3339)
	if cause == nil {
		return checked(tx.Exec("delete from notification_jobs"+ownsJob, job.ID, job.UpdatedAt, stamp))
	}
	attempts := job.Attempts + 1
	status, next := "dead", "9999-12-31T23:59:59Z"
	if attempts < maxJobAttempts {
		// RFC3339 truncates sub-second precision, so round up by 1s to ensure
		// a 1s retry backoff never expires within the same second boundary.
		status, next = "pending", now.Truncate(time.Second).Add(time.Second+retryDelay(attempts)).Format(time.RFC3339)
	}
	msg := []rune(cause.Error())
	return checked(tx.Exec(`update notification_jobs set status=?,attempts=?,next_attempt_at=?,last_error=?,updated_at=?`+ownsJob,
		status, attempts, next, string(msg[:min(240, len(msg))]), stamp, job.ID, job.UpdatedAt, stamp))
}
