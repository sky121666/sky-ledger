package ops

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"slices"
	"strings"

	"sky-ledger/internal/modules/notifications"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5/pgconn"
	"modernc.org/sqlite"
)

const archiveLimit = 128 << 20

var remoteRoutes []func(httpx.API)

func addRemoteRoutes(fn func(httpx.API)) { remoteRoutes = append(remoteRoutes, fn) }

var archiveTooLarge = &errs.AppError{Status: 413, Code: "413", Message: "备份超过 128 MiB，无法生成可恢复的文件，请使用完整数据库备份"}

func export(c *httpx.C) (any, error) {
	return serveArchive(c, archiveLimit)
}

func serveArchive(c *httpx.C, limit int) (any, error) {
	c.Header("Cache-Control", "private, no-store")
	raw, err := encodeArchive(c, limit)
	if err != nil {
		return nil, err
	}
	// Write the exact bytes that passed validation, without re-encoding.
	c.Header("Content-Disposition", "attachment; filename=sky-ledger.json")
	c.Data(200, "application/json; charset=utf-8", raw)
	return nil, nil
}

func exportArchive(c *httpx.C) ([]byte, error) {
	return encodeArchive(c, archiveLimit)
}

func encodeArchive(c *httpx.C, limit int) ([]byte, error) {
	b, err := snapshot(c, limit)
	if err != nil {
		return nil, err
	}
	raw, err := json.Marshal(b)
	if err != nil {
		return nil, err
	}
	if len(raw) > limit {
		return nil, archiveTooLarge
	}
	return raw, nil
}

func currentBook(c *httpx.C) string {
	if c.BookID == "" {
		return "main"
	}
	return c.BookID
}

func snapshot(c *httpx.C, remaining int) (*backup, error) {
	b := backup{
		BookID: archiveBook(currentBook(c)), Format: format, SchemaVersion: 1,
		ExportedAt: c.Stamp(), Data: dataSet{}, Images: []backupImage{},
	}
	for _, t := range slices.Concat(tables, db.BusinessTablesV8()) {
		rows, e := dump(c.Q, t)
		if e != nil {
			return nil, e
		}
		b.Data[t] = rows
	}
	imgRows, e := c.Q.Query("select item_id,mime_type,data,updated_at from inventory_images order by item_id")
	if e != nil {
		return nil, e
	}
	defer imgRows.Close()
	for imgRows.Next() {
		var itemID int64
		var mime, updatedAt string
		var raw []byte
		if e = imgRows.Scan(&itemID, &mime, &raw, &updatedAt); e != nil {
			return nil, e
		}
		// Avoid building a giant JSON buffer when the images alone exceed the cap.
		remaining -= base64.StdEncoding.EncodedLen(len(raw))
		if remaining < 0 {
			return nil, archiveTooLarge
		}
		b.Images = append(b.Images, backupImage{ItemID: itemID, MimeType: mime, Data: base64.StdEncoding.EncodeToString(raw), UpdatedAt: updatedAt})
	}
	if e = imgRows.Err(); e != nil {
		return nil, e
	}
	chs, e := notifications.ExportBackupChannels(c.Q)
	if e != nil {
		return nil, e
	}
	b.NotificationChannels = chs
	b.DuplicateIgnoreRules, e = db.Select[BackupDuplicateIgnoreRule](c.Q, "select id,type,account_id,amount_cents,remark,created_at from duplicate_ignore_rules order by id")
	if e != nil {
		return nil, e
	}
	return &b, nil
}

func restore(c *httpx.C) (any, error) {
	counts, e := readArchive(c, c.Request.Body)
	return gin.H{"counts": counts}, e
}

func restoreArchive(c *httpx.C, raw []byte) (map[string]int, error) {
	if len(raw) > archiveLimit {
		return nil, &errs.AppError{Status: 413, Code: "413", Message: "备份文件过大"}
	}
	return readArchive(c, bytes.NewReader(raw))
}

// Preview and restore must agree on the document shape before issuing a token.
func decodeArchive(in io.Reader, b *backup) error {
	d := json.NewDecoder(in)
	d.UseNumber()
	d.DisallowUnknownFields()
	if d.Decode(b) != nil || d.Decode(new(any)) != io.EOF {
		return errs.Invalid()
	}
	return nil
}

// Local requests are size-limited by httpx before the write transaction starts.
// Remote restores use the same decoder, validation and transaction boundaries.
func readArchive(c *httpx.C, in io.Reader) (map[string]int, error) {
	var b backup
	if err := decodeArchive(in, &b); err != nil {
		return nil, err
	}
	if b.BookID == "" {
		// The last unscoped backup predates all V8 business tables.
		for _, table := range db.BusinessTablesV8() {
			if _, present := b.Data[table]; present {
				return nil, errs.Invalid()
			}
		}
		b.BookID = "main"
	}
	if string(b.BookID) != currentBook(c) {
		return nil, errs.BadRequest("备份与当前账本不匹配")
	}
	counts, err := replace(c.Q, b)
	var sqliteErr *sqlite.Error
	var pgErr *pgconn.PgError
	if errors.As(err, &sqliteErr) && sqliteErr.Code()&255 == 19 ||
		errors.As(err, &pgErr) && (strings.HasPrefix(pgErr.Code, "23") || strings.HasPrefix(pgErr.Code, "22")) {
		return nil, errs.Invalid()
	}
	return counts, err
}

func seedDemo(c *httpx.C) (any, error) {
	n, e := seedDemoData(c)
	return gin.H{"ok": true, "months": 12, "transactions": n}, e
}

func clearData(c *httpx.C) (any, error) {
	if e := clearBusiness(c.Q); e != nil {
		return nil, e
	}
	return httpx.OK()
}

func Register(a httpx.API) {
	a.Route("GET", "/backup/export", export)
	a.WithLimit(archiveLimit).Route("POST", "/backup/restore", restore)
	a.Route("POST", "/backup/seed-demo", seedDemo)
	a.Route("POST", "/backup/clear-data", clearData)
	registerSnapshots(a)
	for _, register := range remoteRoutes {
		register(a)
	}
}
