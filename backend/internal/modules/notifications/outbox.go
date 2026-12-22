package notifications

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"

	"sky-ledger/internal/platform/db"
)

func processDueJobs(ctx context.Context, d *db.DB) error {
	for range 20 {
		job, err := claimJob(ctx, d)
		if errors.Is(err, sql.ErrNoRows) {
			return nil
		}
		if err != nil {
			return err
		}
		if job.Event == budgetCheck {
			err = processCheck(ctx, d, job)
		} else {
			err = processDelivery(ctx, d, job)
		}
		if err != nil {
			return err
		}
	}
	return nil
}

func processCheck(ctx context.Context, d *db.DB, job notificationJob) error {
	alerts, cause := evaluateBudget(ctx, d, job)
	err := d.WithTx(ctx, func(tx *db.Tx) error {
		if err := completeJob(tx, job, cause); err != nil {
			return err
		}
		if cause != nil {
			return nil
		}
		for _, alert := range alerts {
			if _, err := putJob(tx, time.Now(), alert); err != nil {
				return err
			}
		}
		return nil
	})
	// A later write may have requeued this scope while we were reading.
	if errors.Is(err, errLeaseLost) {
		return nil
	}
	return errors.Join(cause, err)
}

type deliveryResult struct {
	channel Channel
	status  string
	message string
	latency int64
	stamp   string
}

// Keep only the candidate IDs across network calls. A slow earlier channel
// must not pin another recipient's stale configuration or credentials.
func enabledChannelIDs(ctx context.Context, d *db.DB) ([]int64, error) {
	rows, err := d.RO.QueryContext(ctx, "select id from notification_channels where enabled=1 order by id")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ids []int64
	for rows.Next() {
		var id int64
		if err = rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

func processDelivery(ctx context.Context, d *db.DB, job notificationJob) error {
	if job.Title == "" && strings.HasPrefix(job.EventKey, "realtime_recurring:") {
		job.Title = fmt.Sprintf("周期记账已自动入账 %d 笔", strings.Count(job.Body, "\n")+1)
	}
	ids, readErr := enabledChannelIDs(ctx, d)
	wants := strings.Split(job.Event, "|")
	var results []deliveryResult
	var failed []error
	for _, id := range ids {
		ch, cfg, err := scanChannel(d.RO, d.RO.QueryRowContext(ctx, selectChannels+" where id=? and enabled=1", id))
		if errors.Is(err, sql.ErrNoRows) {
			continue
		}
		if err != nil {
			readErr = errors.Join(readErr, err)
			continue
		}
		if !slices.ContainsFunc(wants, func(event string) bool { return slices.Contains(ch.Events, event) }) {
			continue
		}
		already, err := sentEventTodayContext(ctx, d.RO, ch.ID, job.EventKey, time.Now().Format(time.DateOnly))
		if err != nil {
			readErr = errors.Join(readErr, err)
			continue
		}
		if already {
			continue
		}
		now := time.Now().UTC()
		if err := renewJob(ctx, d, job, now); err != nil {
			return err
		}
		// Cap all three attempts (including multi-request transports) inside
		// this channel's lease. No database lock is held during network I/O.
		sendCtx, cancel := context.WithDeadline(ctx, now.Add(jobLease-10*time.Second))
		ms, sendErr := deliverWithRetry(sendCtx, ch.Type, cfg, job.Event, job.Title, job.Body)
		cancel()
		res := deliveryResult{channel: ch, status: "sent", latency: ms, stamp: time.Now().UTC().Format(time.RFC3339)}
		if sendErr != nil {
			res.status = "failed"
			res.message = sanitizeError(sendErr.Error(), cfg)
			failed = append(failed, errors.New(res.message))
		}
		results = append(results, res)
	}
	// A failed log write must roll back both the channel status and the
	// acknowledgement. A stale owner may not publish logs or remove the job.
	err := d.WithTx(ctx, func(tx *db.Tx) error {
		if err := completeJob(tx, job, errors.Join(append(failed, readErr)...)); err != nil {
			return err
		}
		for _, res := range results {
			if err := recordDelivery(tx, res.channel, job.EventKey, job.Title, res.status, res.message, res.latency, res.stamp); err != nil {
				return err
			}
		}
		return nil
	})
	return errors.Join(readErr, err)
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
		if err := ctx.Err(); err != nil {
			return lastLatency, err
		}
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
