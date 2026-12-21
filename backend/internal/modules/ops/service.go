package ops

import (
	"strings"

	"sky-ledger/internal/modules/inventory"
	"sky-ledger/internal/modules/notifications"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
)

func replace(q db.Query, b backup) (map[string]int, error) {
	if b.Format != format || b.SchemaVersion != 1 || len(b.Data) != len(tables) || len(b.Data["preferences"]) != 1 {
		return nil, errs.Invalid()
	}
	keys, e := db.Select[secret](q, "select id,base_url,api_key from providers")
	if e != nil {
		return nil, e
	}
	if _, e = q.Exec("delete from inventory_images"); e != nil {
		return nil, e
	}
	if _, e = q.Exec("delete from sync_operations"); e != nil {
		return nil, e
	}
	for i := len(tables) - 1; i >= 0; i-- {
		if _, e = q.Exec("delete from " + tables[i]); e != nil {
			return nil, e
		}
	}
	counts := map[string]int{}
	for _, t := range tables {
		rows := b.Data[t]
		if rows == nil {
			return nil, errs.Invalid()
		}
		fields, e := columns(q, t)
		if e != nil {
			return nil, e
		}
		names := strings.Join(fields, " ")
		for _, r := range rows {
			if e = validate(t, r, fields); e != nil {
				return nil, e
			}
			if _, e = r.Save(q, t, 0, names); e != nil {
				return nil, e
			}
		}
		counts[t] = len(rows)
	}
	for _, img := range b.Images {
		data, mime, sum, err := inventory.DecodeImage(img.Data)
		if err != nil {
			return nil, err
		}
		if _, e = q.Exec("insert into inventory_images(item_id,mime_type,sha256,data,updated_at) values(?,?,?,?,?)", img.ItemID, mime, sum, data, img.UpdatedAt); e != nil {
			return nil, e
		}
	}
	if b.NotificationChannels != nil {
		if e = notifications.RestoreBackupChannels(q, b.NotificationChannels); e != nil {
			return nil, e
		}
		counts["notification_channels"] = len(b.NotificationChannels)
	}
	for _, p := range keys {
		if _, e = q.Exec("update providers set api_key=? where id=? and base_url=?", p.APIKey, p.ID, p.BaseURL); e != nil {
			return nil, e
		}
	}
	if e = db.ResetPostgresSequences(q); e != nil {
		return nil, e
	}
	return counts, checkBalances(q)
}
