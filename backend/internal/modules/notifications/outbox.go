package notifications

import (
	"context"
	"errors"
	"fmt"
	"log"
	"slices"
	"strings"
	"time"

	"sky-ledger/internal/platform/db"
)

const maxJobAttempts = 8

type notificationJob struct {
	ID          int64
	EventKey    string
	Event       string
	Title       string
	Body        string
	Attempts    int
	NextAttempt string
	LastError   string
	CreatedAt   string
	UpdatedAt   string
}

func queueRealtime(d *db.DB, now time.Time, matchEvents []string, eventKey, title, body string) {
	if e := getEngineFor(d); e != nil && e.async {
		e.submit(func() { enqueueJob(d, now, matchEvents, eventKey, title, body) })
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	sendRealtime(ctx, d, now, matchEvents, eventKey, title, body)
}

func enqueueJob(d *db.DB, now time.Time, matchEvents []string, eventKey, title, body string) {
	if d == nil || eventKey == "" || len(matchEvents) == 0 {
		return
	}
	events := strings.Join(matchEvents, "|")
	stamp := now.UTC().Format(time.RFC3339)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	var err error
	for attempt := 0; attempt < 3; attempt++ {
		err = d.WithTx(ctx, func(tx *db.Tx) error {
			_, e := tx.Exec(`insert into notification_jobs(event_key,event,title,body,next_attempt_at,created_at,updated_at) values(?,?,?,?,?,?,?) on conflict (event_key) do nothing`,
				eventKey, events, title, body, stamp, stamp, stamp)
			return e
		})
		if err == nil {
			return
		}
		if !sleepContext(ctx, time.Duration(attempt+1)*100*time.Millisecond) {
			break
		}
	}
	log.Printf("notification job enqueue failed: %v", err)
}

func processDueJobs(ctx context.Context, d *db.DB) error {
	if d == nil {
		return nil
	}
	rows, err := d.RO.QueryContext(ctx, `select id,event_key,event,title,body,attempts,next_attempt_at,last_error,created_at,updated_at
		from notification_jobs where status='pending' and attempts<? and next_attempt_at<=? order by id limit 20`, maxJobAttempts, time.Now().UTC().Format(time.RFC3339))
	if err != nil {
		return err
	}
	jobs := []notificationJob{}
	for rows.Next() {
		var job notificationJob
		if err = rows.Scan(&job.ID, &job.EventKey, &job.Event, &job.Title, &job.Body, &job.Attempts, &job.NextAttempt, &job.LastError, &job.CreatedAt, &job.UpdatedAt); err != nil {
			_ = rows.Close()
			return err
		}
		jobs = append(jobs, job)
	}
	err = rows.Err()
	_ = rows.Close()
	if err != nil {
		return err
	}
	for _, job := range jobs {
		if err = processJob(ctx, d, job); err != nil {
			updateJobFailure(ctx, d, job, err)
		} else {
			_, _ = d.RW.ExecContext(ctx, "delete from notification_jobs where id=?", job.ID)
		}
	}
	return nil
}

func processJob(ctx context.Context, d *db.DB, job notificationJob) error {
	chs, cfgs, err := listRawChannels(d.RO)
	if err != nil {
		return err
	}
	wants := strings.Split(job.Event, "|")
	today := time.Now().Format(time.DateOnly)
	failed := []string{}
	matched := 0
	for i, ch := range chs {
		subscribed := false
		for _, want := range wants {
			if slices.Contains(ch.Events, want) {
				subscribed = true
				break
			}
		}
		if !subscribed {
			continue
		}
		matched++
		already, err := sentEventToday(d.RO, ch.ID, job.EventKey, today)
		if err != nil {
			failed = append(failed, err.Error())
			continue
		}
		if already {
			continue
		}
		ms, sendErr := deliverWithRetry(ctx, ch.Type, cfgs[i], job.Event, job.Title, job.Body)
		status, errMsg := "sent", ""
		if sendErr != nil {
			status = "failed"
			errMsg = sanitizeError(sendErr.Error(), cfgs[i])
			failed = append(failed, errMsg)
		}
		if err = d.WithTx(ctx, func(tx *db.Tx) error {
			return recordDelivery(tx, ch, job.EventKey, job.Title, status, errMsg, ms, time.Now().UTC().Format(time.RFC3339))
		}); err != nil {
			failed = append(failed, err.Error())
		}
	}
	if matched == 0 || len(failed) == 0 {
		return nil
	}
	return errors.New(strings.Join(failed, "; "))
}

func updateJobFailure(ctx context.Context, d *db.DB, job notificationJob, cause error) {
	attempts := job.Attempts + 1
	status := "pending"
	next := "9999-12-31T23:59:59Z"
	if attempts < maxJobAttempts {
		next = time.Now().UTC().Add(retryDelay(attempts)).Format(time.RFC3339)
	} else {
		status = "dead"
	}
	msg := cause.Error()
	if r := []rune(msg); len(r) > 240 {
		msg = string(r[:240])
	}
	_, _ = d.RW.ExecContext(ctx, `update notification_jobs set status=?,attempts=?,next_attempt_at=?,last_error=?,updated_at=? where id=?`,
		status, attempts, next, msg, time.Now().UTC().Format(time.RFC3339), job.ID)
}

func retryDelay(attempt int) time.Duration {
	if attempt < 1 {
		attempt = 1
	}
	delay := time.Second * time.Duration(1<<min(attempt-1, 8))
	if delay > time.Hour {
		return time.Hour
	}
	return delay
}

func deliverWithRetry(ctx context.Context, typ string, cfg map[string]any, event, title, body string) (int64, error) {
	var lastLatency int64
	var lastErr error
	for attempt := 0; attempt < 3; attempt++ {
		lastLatency, lastErr = deliver(ctx, typ, cfg, event, title, body)
		if lastErr == nil {
			return lastLatency, nil
		}
		if attempt < 2 && !sleepContext(ctx, time.Duration(attempt+1)*250*time.Millisecond) {
			break
		}
	}
	return lastLatency, fmt.Errorf("重试 3 次后仍失败: %w", lastErr)
}

func sleepContext(ctx context.Context, delay time.Duration) bool {
	t := time.NewTimer(delay)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-t.C:
		return true
	}
}
