package ops

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"

	"sky-ledger/internal/platform/auth"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"

	"github.com/gin-gonic/gin"
)

const maxLocalSnapshots = 10

var (
	snapshotIDPattern   = regexp.MustCompile(`^snap-([0-9]{8}T[0-9]{9}Z)-([a-z0-9][a-z0-9_-]{0,31})$`)
	reasonCleanRegex    = regexp.MustCompile(`[^a-z0-9_-]+`)
	snapshotUnsupported = &errs.AppError{
		Status:  501,
		Code:    "501",
		Message: "当前数据库驱动不支持本地 SQLite 快照",
	}
)

type SnapshotItem struct {
	ID        string `json:"id"`
	Reason    string `json:"reason"`
	SizeBytes int64  `json:"size_bytes"`
	CreatedAt string `json:"created_at"`
}

type createSnapshotInput struct {
	Reason string `json:"reason"`
}

func registerSnapshots(a httpx.API) {
	wrap := func(h httpx.Handler) httpx.Handler {
		return func(c *httpx.C) (any, error) {
			c.Header("Cache-Control", "no-store")
			if auth.SessionID(c.Context) == 0 {
				return nil, errs.Forbidden("仅账本所有者可管理本地快照")
			}
			return h(c)
		}
	}
	ro := a.ReadOnly()
	ro.Route("GET", "/ops/snapshots", wrap(listSnapshotsHandler))
	ro.Route("POST", "/ops/snapshots", wrap(createSnapshotHandler))
	ro.Route("POST", "/ops/snapshots/:snapshot_id/restore", wrap(restoreSnapshotHandler))
	ro.Route("DELETE", "/ops/snapshots/:snapshot_id", wrap(deleteSnapshotHandler))
}

func listSnapshotsHandler(c *httpx.C) (any, error) {
	if c.DB.Driver() != db.DriverSQLite {
		return gin.H{"supported": false, "items": []SnapshotItem{}}, nil
	}
	dir, err := snapshotDirFor(c.Request.Context(), c.DB, currentBook(c))
	if err != nil {
		return nil, err
	}
	items, err := listSnapshots(dir)
	if err != nil {
		return nil, err
	}
	return gin.H{"supported": true, "items": items}, nil
}

func createSnapshotHandler(c *httpx.C) (any, error) {
	if c.DB.Driver() != db.DriverSQLite {
		return nil, snapshotUnsupported
	}
	var input createSnapshotInput
	if c.Request.ContentLength != 0 {
		var err error
		if input, err = httpx.Bind[createSnapshotInput](c); err != nil {
			return nil, err
		}
	}
	dir, err := snapshotDirFor(c.Request.Context(), c.DB, currentBook(c))
	if err != nil {
		return nil, err
	}
	item, err := createLocalSnapshot(c.Request.Context(), c.DB, dir, c.Now, input.Reason, "")
	if err != nil {
		return nil, err
	}
	c.StatusCode = 201
	return item, nil
}

func deleteSnapshotHandler(c *httpx.C) (any, error) {
	if c.DB.Driver() != db.DriverSQLite {
		return nil, snapshotUnsupported
	}
	id := strings.TrimSpace(c.Param("snapshot_id"))
	if !snapshotIDPattern.MatchString(id) {
		return nil, errs.BadRequest("无效的快照标识")
	}
	dir, err := snapshotDirFor(c.Request.Context(), c.DB, currentBook(c))
	if err != nil {
		return nil, err
	}
	if err := os.Remove(filepath.Join(dir, id+".db")); err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil, errs.NotFound("快照不存在")
		}
		return nil, err
	}
	return httpx.OK()
}

func restoreSnapshotHandler(c *httpx.C) (any, error) {
	if c.DB.Driver() != db.DriverSQLite {
		return nil, snapshotUnsupported
	}
	id := strings.TrimSpace(c.Param("snapshot_id"))
	if !snapshotIDPattern.MatchString(id) {
		return nil, errs.BadRequest("无效的快照标识")
	}
	ctx := c.Request.Context()
	dir, err := snapshotDirFor(ctx, c.DB, currentBook(c))
	if err != nil {
		return nil, err
	}
	snapPath := filepath.Join(dir, id+".db")
	info, err := os.Lstat(snapPath)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil, errs.NotFound("快照不存在")
		}
		return nil, err
	}
	if !info.Mode().IsRegular() || info.Size() == 0 {
		return nil, errs.BadRequest("快照文件已损坏")
	}
	if err := verifySnapshotFile(ctx, snapPath); err != nil {
		return nil, errs.BadRequest("快照文件校验失败")
	}
	targetItem, _ := parseSnapshotFilename(info.Name(), info.Size(), info.ModTime())
	safetyItem, err := createLocalSnapshot(ctx, c.DB, dir, c.Now, "pre-restore", id)
	if err != nil {
		return nil, err
	}
	if err := restoreFromSnapshotFile(ctx, c.DB, snapPath); err != nil {
		return nil, err
	}
	_ = pruneSnapshots(dir, maxLocalSnapshots, "")
	return gin.H{"ok": true, "restored": targetItem, "safety_snapshot": safetyItem}, nil
}

func snapshotDirFor(ctx context.Context, d *db.DB, bookID string) (string, error) {
	var dbPath string
	if err := d.RO.QueryRowContext(ctx, "select file from pragma_database_list where name='main'").Scan(&dbPath); err != nil {
		return "", err
	}
	if !filepath.IsAbs(dbPath) {
		return "", errs.Internal("无法定位本地 SQLite 数据库路径")
	}
	base := filepath.Join(filepath.Dir(dbPath), "snapshots")
	if bookID != "" && bookID != "main" {
		return filepath.Join(base, bookID), nil
	}
	return base, nil
}

func sanitizeSnapshotReason(raw string) string {
	s := strings.ToLower(strings.TrimSpace(raw))
	s = reasonCleanRegex.ReplaceAllString(s, "-")
	s = strings.Trim(s, "-_")
	if len(s) > 32 {
		s = strings.Trim(s[:32], "-_")
	}
	if s == "" || !((s[0] >= 'a' && s[0] <= 'z') || (s[0] >= '0' && s[0] <= '9')) {
		return "manual"
	}
	return s
}

func formatSnapshotStamp(t time.Time) string {
	u := t.UTC()
	return fmt.Sprintf("%s%03dZ", u.Format("20060102T150405"), u.Nanosecond()/1e6)
}

func parseSnapshotFilename(name string, size int64, modTime time.Time) (SnapshotItem, bool) {
	if !strings.HasSuffix(name, ".db") {
		return SnapshotItem{}, false
	}
	id := strings.TrimSuffix(name, ".db")
	m := snapshotIDPattern.FindStringSubmatch(id)
	if m == nil {
		return SnapshotItem{}, false
	}
	createdAt := modTime.UTC().Format(time.RFC3339)
	if ts, err := time.Parse("20060102T150405", m[1][:15]); err == nil {
		createdAt = ts.UTC().Format(time.RFC3339)
	}
	return SnapshotItem{ID: id, Reason: m[2], SizeBytes: size, CreatedAt: createdAt}, true
}

func listSnapshots(dir string) ([]SnapshotItem, error) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return []SnapshotItem{}, nil
		}
		return nil, err
	}
	items := make([]SnapshotItem, 0, len(entries))
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		info, err := entry.Info()
		if err != nil || !info.Mode().IsRegular() {
			continue
		}
		if item, ok := parseSnapshotFilename(entry.Name(), info.Size(), info.ModTime()); ok {
			items = append(items, item)
		}
	}
	slices.SortFunc(items, func(a, b SnapshotItem) int {
		if a.ID > b.ID {
			return -1
		}
		if a.ID < b.ID {
			return 1
		}
		return 0
	})
	return items, nil
}

func createLocalSnapshot(ctx context.Context, d *db.DB, dir string, now time.Time, reason, keepID string) (SnapshotItem, error) {
	if err := os.MkdirAll(dir, 0700); err != nil {
		return SnapshotItem{}, err
	}
	cleanReason := sanitizeSnapshotReason(reason)
	ts := now.UTC()
	if ts.IsZero() {
		ts = time.Now().UTC()
	}
	var id, finalPath string
	for range 1000 {
		id = fmt.Sprintf("snap-%s-%s", formatSnapshotStamp(ts), cleanReason)
		finalPath = filepath.Join(dir, id+".db")
		if _, err := os.Lstat(finalPath); errors.Is(err, os.ErrNotExist) {
			break
		}
		ts = ts.Add(time.Millisecond)
	}
	tmpPath := filepath.Join(dir, "."+id+".tmp")
	_ = os.Remove(tmpPath)
	if _, err := d.RW.ExecContext(ctx, "VACUUM INTO ?", tmpPath); err != nil {
		_ = os.Remove(tmpPath)
		return SnapshotItem{}, err
	}
	if err := os.Chmod(tmpPath, 0600); err != nil {
		_ = os.Remove(tmpPath)
		return SnapshotItem{}, err
	}
	if err := os.Rename(tmpPath, finalPath); err != nil {
		_ = os.Remove(tmpPath)
		return SnapshotItem{}, err
	}
	info, err := os.Stat(finalPath)
	if err != nil {
		return SnapshotItem{}, err
	}
	if err := pruneSnapshots(dir, maxLocalSnapshots, keepID); err != nil {
		return SnapshotItem{}, err
	}
	item, _ := parseSnapshotFilename(info.Name(), info.Size(), info.ModTime())
	return item, nil
}

func pruneSnapshots(dir string, limit int, keepID string) error {
	items, err := listSnapshots(dir)
	if err != nil || len(items) <= limit {
		return err
	}
	kept := 0
	for _, item := range items {
		if item.ID == keepID || kept < limit {
			if item.ID != keepID {
				kept++
			}
			continue
		}
		_ = os.Remove(filepath.Join(dir, item.ID+".db"))
	}
	return nil
}
