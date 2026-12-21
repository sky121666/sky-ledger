package notifications

import (
	"database/sql"
	"encoding/json"
	"strings"
	"time"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

func scanChannel(q db.Query, row interface{ Scan(...any) error }) (Channel, map[string]any, error) {
	var ch Channel
	var enabledInt int
	var eventsRaw, cfgRaw string
	err := row.Scan(
		&ch.ID, &ch.Type, &ch.Name, &enabledInt, &eventsRaw, &ch.ScheduleHour,
		&cfgRaw, &ch.LastStatus, &ch.LastError, &ch.LastSentAt, &ch.CreatedAt, &ch.UpdatedAt,
	)
	if err != nil {
		return ch, nil, err
	}
	ch.Enabled = enabledInt == 1
	ch.Events = []string{}
	_ = json.Unmarshal([]byte(eventsRaw), &ch.Events)
	rawCfg := map[string]any{}
	_ = json.Unmarshal([]byte(cfgRaw), &rawCfg)
	if rawCfg, err = decryptConfigSecrets(q, rawCfg); err != nil {
		return ch, nil, err
	}
	ch.Config, ch.HasSecret, ch.SecretPreview = redactConfig(rawCfg)
	return ch, rawCfg, nil
}

const selectChannels = `select id,type,name,enabled,events,schedule_hour,config,last_status,last_error,last_sent_at,created_at,updated_at from notification_channels`

func listChannels(q db.Query) ([]Channel, error) {
	rows, err := q.Query(selectChannels + " order by id desc")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Channel{}
	for rows.Next() {
		ch, _, err := scanChannel(q, rows)
		if err != nil {
			return nil, err
		}
		out = append(out, ch)
	}
	return out, rows.Err()
}

func listRawChannels(q db.Query) ([]Channel, []map[string]any, error) {
	rows, err := q.Query(selectChannels + " where enabled=1 order by id")
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	chs := []Channel{}
	cfgs := []map[string]any{}
	for rows.Next() {
		ch, cfg, err := scanChannel(q, rows)
		if err != nil {
			return nil, nil, err
		}
		chs = append(chs, ch)
		cfgs = append(cfgs, cfg)
	}
	return chs, cfgs, rows.Err()
}

func getChannel(q db.Query, id int64) (Channel, map[string]any, error) {
	ch, cfg, err := scanChannel(q, q.QueryRow(selectChannels+" where id=?", id))
	if err == sql.ErrNoRows {
		return ch, nil, errs.NotFound("通知通道不存在")
	}
	return ch, cfg, err
}

func saveChannel(c *httpx.C) (any, error) {
	in, err := httpx.Bind[ChannelInput](c)
	if err != nil {
		return nil, err
	}
	name := strings.TrimSpace(in.Name)
	typ := strings.TrimSpace(in.Type)
	events := in.Events
	if events == nil {
		events = []string{}
	}
	hour := -1
	if in.ScheduleHour != nil {
		hour = *in.ScheduleHour
	}
	enabled := true
	if in.Enabled != nil {
		enabled = *in.Enabled
	}
	cfg := in.Config
	if cfg == nil {
		cfg = map[string]any{}
	}
	if c.ID > 0 {
		old, oldCfg, err := getChannel(c.Q, c.ID)
		if err != nil {
			return nil, err
		}
		if typ == "" {
			typ = old.Type
		}
		if in.Enabled == nil {
			enabled = old.Enabled
		}
		if in.ScheduleHour == nil {
			hour = old.ScheduleHour
		}
		if in.Events == nil {
			events = old.Events
		}
		cfg = mergeSecrets(oldCfg, cfg)
	}
	if err = validateChannel(typ, name, events, hour, cfg); err != nil {
		return nil, err
	}
	evJSON, err := json.Marshal(events)
	if err != nil {
		return nil, err
	}
	if cfg, err = encryptConfigSecrets(c.Q, cfg); err != nil {
		return nil, err
	}
	cfgJSON, err := json.Marshal(cfg)
	if err != nil {
		return nil, err
	}
	enabledInt := 0
	if enabled {
		enabledInt = 1
	}
	stamp := c.Stamp()
	id := c.ID
	if id == 0 {
		id, err = db.Insert(c.Q,
			"insert into notification_channels(type,name,enabled,events,schedule_hour,config,created_at,updated_at) values(?,?,?,?,?,?,?,?)",
			typ, name, enabledInt, string(evJSON), hour, string(cfgJSON), stamp, stamp,
		)
		if err != nil {
			return nil, err
		}
	} else {
		if _, err = c.Q.Exec(
			"update notification_channels set type=?,name=?,enabled=?,events=?,schedule_hour=?,config=?,updated_at=? where id=?",
			typ, name, enabledInt, string(evJSON), hour, string(cfgJSON), stamp, id,
		); err != nil {
			return nil, err
		}
	}
	ch, _, err := getChannel(c.Q, id)
	return ch, err
}

func recordDelivery(q db.Query, ch Channel, event, title, status, errMsg string, latencyMs int64, stamp string) error {
	if _, err := q.Exec(
		"update notification_channels set last_status=?,last_error=?,last_sent_at=? where id=?",
		status, errMsg, stamp, ch.ID,
	); err != nil {
		return err
	}
	if _, err := q.Exec(
		"insert into notification_logs(channel_id,channel_name,channel_type,event,title,status,error,latency_ms,created_at) values(?,?,?,?,?,?,?,?,?)",
		ch.ID, ch.Name, ch.Type, event, title, status, errMsg, latencyMs, stamp,
	); err != nil {
		return err
	}
	_, err := q.Exec("delete from notification_logs where id not in (select id from notification_logs order by id desc limit 100)")
	return err
}

func listLogs(q db.Query) ([]Log, error) {
	return db.Select[Log](q, "select id,channel_id,channel_name,channel_type,event,title,status,error,latency_ms,created_at from notification_logs order by id desc limit 30")
}

func sentToday(q db.Query, channelID int64, today string) (bool, error) {
	return sentEventToday(q, channelID, "daily_digest", today)
}

func sentEventToday(q db.Query, channelID int64, event, today string) (bool, error) {
	day, err := time.ParseInLocation(time.DateOnly, today, time.Local)
	if err != nil {
		return false, err
	}
	start := day.UTC().Format(time.RFC3339)
	end := day.AddDate(0, 0, 1).UTC().Format(time.RFC3339)
	var ok bool
	err = q.QueryRow(
		"select exists(select 1 from notification_logs where channel_id=? and event=? and status='sent' and created_at>=? and created_at<?)",
		channelID, event, start, end,
	).Scan(&ok)
	return ok, err
}

// BackupChannel carries a redacted notification channel configuration for backup/restore.
type BackupChannel struct {
	ID           int64          `json:"id"`
	Type         string         `json:"type"`
	Name         string         `json:"name"`
	Enabled      bool           `json:"enabled"`
	Events       []string       `json:"events"`
	ScheduleHour int            `json:"schedule_hour"`
	Config       map[string]any `json:"config"`
	CreatedAt    string         `json:"created_at"`
	UpdatedAt    string         `json:"updated_at"`
}

func ExportBackupChannels(q db.Query) ([]BackupChannel, error) {
	rows, err := q.Query(selectChannels + " order by id")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []BackupChannel{}
	for rows.Next() {
		ch, _, err := scanChannel(q, rows)
		if err != nil {
			return nil, err
		}
		out = append(out, BackupChannel{
			ID:           ch.ID,
			Type:         ch.Type,
			Name:         ch.Name,
			Enabled:      ch.Enabled,
			Events:       ch.Events,
			ScheduleHour: ch.ScheduleHour,
			Config:       ch.Config,
			CreatedAt:    ch.CreatedAt,
			UpdatedAt:    ch.UpdatedAt,
		})
	}
	return out, rows.Err()
}

func RestoreBackupChannels(q db.Query, items []BackupChannel) error {
	existing := map[string]map[string]any{}
	rows, err := q.Query(selectChannels + " order by id")
	if err != nil {
		return err
	}
	for rows.Next() {
		ch, cfg, err := scanChannel(q, rows)
		if err != nil {
			_ = rows.Close()
			return err
		}
		existing[keyForChannel(ch.ID, ch.Type)] = cfg
	}
	_ = rows.Close()
	if err = rows.Err(); err != nil {
		return err
	}
	if _, err = q.Exec("delete from notification_channels"); err != nil {
		return err
	}
	for _, it := range items {
		if !httpx.In(it.Type, validTypes) || strings.TrimSpace(it.Name) == "" {
			return errs.Invalid()
		}
		if it.ScheduleHour < -1 || it.ScheduleHour > 23 {
			return errs.Invalid()
		}
		events := it.Events
		if events == nil {
			events = []string{}
		}
		for _, ev := range events {
			if !httpx.In(ev, validEvents) {
				return errs.Invalid()
			}
		}
		cfg := it.Config
		if cfg == nil {
			cfg = map[string]any{}
		}
		if oldCfg, ok := existing[keyForChannel(it.ID, it.Type)]; ok {
			cfg = mergeSecrets(oldCfg, cfg)
		}
		evJSON, err := json.Marshal(events)
		if err != nil {
			return err
		}
		if cfg, err = encryptConfigSecrets(q, cfg); err != nil {
			return err
		}
		cfgJSON, err := json.Marshal(cfg)
		if err != nil {
			return err
		}
		enabled := 0
		if it.Enabled {
			enabled = 1
		}
		if _, err = q.Exec(
			"insert into notification_channels(id,type,name,enabled,events,schedule_hour,config,created_at,updated_at) values(?,?,?,?,?,?,?,?,?)",
			it.ID, it.Type, strings.TrimSpace(it.Name), enabled, string(evJSON), it.ScheduleHour, string(cfgJSON), it.CreatedAt, it.UpdatedAt,
		); err != nil {
			return err
		}
	}
	return nil
}

func keyForChannel(id int64, typ string) string {
	b, _ := json.Marshal([]any{id, typ})
	return string(b)
}
