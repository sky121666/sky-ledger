package webhooks

import (
	"cmp"
	"strconv"
	"time"

	"sky-ledger/internal/platform/auth"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"

	"github.com/gin-gonic/gin"
)

func RegisterPublic(a httpx.API, failureLim, successLim *auth.Limiter) {
	pending := &pendingRecords{active: make(map[recordKey]chan struct{})}
	a.PrepareWrite("/webhooks/quick-record", func(c *httpx.C, write httpx.Write) (any, error) {
		ip := c.ClientIP()
		if wait, blocked := failureLim.Check(ip, c.Now); blocked {
			c.Header("Retry-After", strconv.Itoa(wait))
			return nil, errs.TooManyRequests("尝试次数过多，请稍后再试")
		}
		plain := extractBearer(c)
		tok, err := findActiveByPlain(c.Q, plain, false)
		if err != nil {
			failureLim.RecordFailure(ip, c.Now)
			return nil, err
		}
		// Token IDs are local to each book. Count admission after the request
		// body, before waiting for a replay or calling the AI provider.
		key := "token:" + cmp.Or(c.BookID, "main") + ":" + strconv.FormatInt(tok.ID, 10)
		if wait, blocked := successLim.Take(key, time.Now()); blocked {
			c.Header("Retry-After", strconv.Itoa(wait))
			return nil, errs.TooManyRequests("Webhook Token 调用过于频繁，请稍后再试")
		}
		failureLim.Reset(ip)
		source, tx, err := pending.handleQuickRecord(c, write, plain, tok)
		if err != nil {
			return nil, err
		}
		c.StatusCode = 201
		return gin.H{"ok": true, "source": source, "transaction": tx}, nil
	})
}

func Register(a httpx.API) {
	const base = "/webhooks/tokens"
	a.Route("GET", base, func(c *httpx.C) (any, error) {
		return httpx.Items(listTokens(c.Q))
	})
	a.Route("POST", base, func(c *httpx.C) (any, error) {
		plain, item, err := createToken(c)
		if err != nil {
			return nil, err
		}
		c.StatusCode = 201
		return gin.H{"token": plain, "item": item}, nil
	})
	a.Route("PATCH", base+"/:id", func(c *httpx.C) (any, error) {
		return patchToken(c)
	})
	a.DeleteRow(base, "webhook_tokens")
}
