package ops

import (
	"encoding/base64"

	"sky-ledger/internal/modules/notifications"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/httpx"

	"github.com/gin-gonic/gin"
)

func export(c *httpx.C) (any, error) {
	b := backup{Format: format, SchemaVersion: 1, ExportedAt: c.Stamp(), Data: dataSet{}}
	for _, t := range tables {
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
	c.Header("Content-Disposition", "attachment; filename=sky-ledger.json")
	return b, nil
}

func restore(c *httpx.C) (any, error) {
	b, e := httpx.Bind[backup](c)
	if e != nil {
		return nil, e
	}
	counts, e := replace(c.Q, b)
	return gin.H{"counts": counts}, e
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
	a.WithLimit(128<<20).Route("POST", "/backup/restore", restore)
	a.Route("POST", "/backup/seed-demo", seedDemo)
	a.Route("POST", "/backup/clear-data", clearData)
}
