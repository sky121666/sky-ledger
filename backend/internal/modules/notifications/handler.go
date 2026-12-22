package notifications

import (
	"encoding/json"
	"strconv"
	"strings"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"

	"github.com/gin-gonic/gin"
)

func Register(a httpx.API) {
	const base = "/notifications/channels"
	a.Route("GET", base, func(c *httpx.C) (any, error) {
		return httpx.Items(listChannels(c.Q))
	})
	a.Writes(base, saveChannel)
	a.DeleteRow(base, "notification_channels")

	a.ReadOnly().Route("POST", base+"/:id/test", func(c *httpx.C) (any, error) {
		ch, cfg, err := getChannel(c.Q, c.ID)
		if err != nil {
			return nil, err
		}
		title := "sky账本通知测试"
		body := "通道「" + ch.Name + "」已连接成功。\n发送时间：" + c.Now.Format("2006-01-02 15:04:05")
		ms, sendErr := deliver(c.Request.Context(), ch.Type, cfg, "test", title, body)
		status, errMsg, msg := "sent", "", "测试消息已送达"
		ok := true
		if sendErr != nil {
			ok = false
			status = "failed"
			errMsg = sanitizeError(sendErr.Error(), cfg)
			msg = errMsg
		}
		if err = c.DB.WithTx(c.Request.Context(), func(tx *db.Tx) error {
			return recordDelivery(tx, ch, "test", title, status, errMsg, ms, c.Stamp())
		}); err != nil {
			return nil, err
		}
		return gin.H{"ok": ok, "latency_ms": ms, "message": msg}, nil
	})

	a.Route("GET", "/notifications/logs", func(c *httpx.C) (any, error) {
		limit := 50
		if raw := c.Query("limit"); raw != "" {
			n, err := strconv.ParseUint(raw, 10, 8)
			if err != nil || n == 0 {
				return nil, errs.Invalid()
			}
			limit = int(n)
		}
		return httpx.Items(listLogs(c.Q, limit, c.Query("status")))
	})

	a.ReadOnly().Route("POST", "/notifications/dispatch", func(c *httpx.C) (any, error) {
		return dispatchDue(c.Request.Context(), c.DB, c.Now, true)
	})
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
