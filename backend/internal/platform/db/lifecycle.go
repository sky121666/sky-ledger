package db

import (
	"context"
	"fmt"
	"strings"
	"time"
)

const (
	defaultSQLiteROMaxIdle = 4
	defaultSQLiteRWMaxIdle = 1
)

// Checkpoint runs SQLite PRAGMA wal_checkpoint(<mode>) on the RW pool.
// Supported modes: PASSIVE, FULL, RESTART, TRUNCATE.
func (d *DB) Checkpoint(ctx context.Context, mode string) (busy, logFrames, checkpointed int, err error) {
	if d == nil || d.RW == nil || d.driver != DriverSQLite {
		return 0, 0, 0, nil
	}
	m := strings.ToUpper(strings.TrimSpace(mode))
	if m == "" {
		m = "PASSIVE"
	}
	switch m {
	case "PASSIVE", "FULL", "RESTART", "TRUNCATE":
	default:
		return 0, 0, 0, fmt.Errorf("unsupported sqlite checkpoint mode: %s", mode)
	}
	if ctx == nil {
		ctx = context.Background()
	}
	err = d.RW.QueryRowContext(ctx, "PRAGMA wal_checkpoint("+m+")").Scan(&busy, &logFrames, &checkpointed)
	return busy, logFrames, checkpointed, err
}

// Quiesce drains SQLite WAL frames and releases idle RO/RW connections so
// mobile OS suspension does not hold file locks or WAL read-marks.
func (d *DB) Quiesce(ctx context.Context) error {
	if d == nil || d.driver != DriverSQLite {
		return nil
	}
	if ctx == nil {
		ctx = context.Background()
	}
	if d.RO != nil {
		d.RO.SetMaxIdleConns(0)
	}
	var cpErr error
	if d.RW != nil {
		_, _, _, cpErr = d.Checkpoint(ctx, "TRUNCATE")
		if cpErr != nil {
			fallbackCtx, cancel := context.WithTimeout(context.Background(), 500*time.Millisecond)
			defer cancel()
			if _, _, _, passiveErr := d.Checkpoint(fallbackCtx, "PASSIVE"); passiveErr == nil {
				cpErr = nil
			}
		}
		d.RW.SetMaxIdleConns(0)
	}
	return cpErr
}

// Unquiesce restores SQLite idle connection pool limits for foreground use.
func (d *DB) Unquiesce() {
	if d == nil || d.driver != DriverSQLite {
		return
	}
	if d.RO != nil {
		d.RO.SetMaxIdleConns(defaultSQLiteROMaxIdle)
	}
	if d.RW != nil {
		d.RW.SetMaxIdleConns(defaultSQLiteRWMaxIdle)
	}
}
