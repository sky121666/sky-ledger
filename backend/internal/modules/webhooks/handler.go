package webhooks

import (
	"strconv"

	"sky-ledger/internal/platform/auth"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"

	"github.com/gin-gonic/gin"
)

func RegisterPublic(a httpx.API, lim *auth.Limiter) {
	a.Route("POST", "/webhooks/quick-record", func(c *httpx.C) (any, error) {
		ip := c.ClientIP()
		if wait, blocked := lim.Check(ip, c.Now); blocked {
			c.Header("Retry-After", strconv.Itoa(wait))
			return nil, errs.TooManyRequests("尝试次数过多，请稍后再试")
		}
		plain := extractBearer(c)
		tok, err := findActiveByPlain(c.Q, plain)
		if err != nil {
			lim.RecordFailure(ip, c.Now)
			return nil, err
		}
		lim.Reset(ip)
		source, tx, err := handleQuickRecord(c, tok)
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
