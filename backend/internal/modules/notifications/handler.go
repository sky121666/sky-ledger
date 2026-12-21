package notifications

import (
	"sky-ledger/internal/platform/db"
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
		if err = a.DB.WithTx(c.Request.Context(), func(tx *db.Tx) error {
			return recordDelivery(tx, ch, "test", title, status, errMsg, ms, c.Stamp())
		}); err != nil {
			return nil, err
		}
		return gin.H{"ok": ok, "latency_ms": ms, "message": msg}, nil
	})

	a.Route("GET", "/notifications/logs", func(c *httpx.C) (any, error) {
		return httpx.Items(listLogs(c.Q))
	})

	a.ReadOnly().Route("POST", "/notifications/dispatch", func(c *httpx.C) (any, error) {
		return dispatchDue(c.Request.Context(), a.DB, c.Now, true)
	})
}
