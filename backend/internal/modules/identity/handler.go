package identity

import (
	"encoding/json"
	"strconv"
	"strings"

	"sky-ledger/internal/platform/auth"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"

	"github.com/gin-gonic/gin"
)

func Register(a httpx.API, k auth.Key, lim *auth.Limiter) {
	a.Use(auth.TrackActivity(a.DB))
	a.Route("GET", "/health", func(c *httpx.C) (any, error) {
		ok, e := initialized(c.Q)
		if e != nil {
			return nil, e
		}
		version, e := db.SchemaVersion(c.Q)
		return gin.H{
			"status":             "ok",
			"version":            "2.2.0",
			"schema_version":     version,
			"initialized":        ok,
			"db_driver":          c.DB.Driver(),
			"encryption_enabled": c.DB.Vault().Enabled(),
		}, e
	})

	a.Route("GET", "/auth/status", func(c *httpx.C) (any, error) {
		var u any
		ok, e := initialized(c.Q)
		if e != nil {
			return nil, e
		}
		if k.Valid(c.Context, c.Q) == nil {
			u, e = profile(c)
		}
		return gin.H{
			"initialized":        ok,
			"authenticated":      u != nil,
			"user":               u,
			"db_driver":          c.DB.Driver(),
			"encryption_enabled": c.DB.Vault().Enabled(),
		}, e
	})
	for _, op := range []string{"init", "login"} {
		routes := a
		if op == "login" {
			routes = a.ReadOnly()
		}
		isInit := op == "init"
		routes.Route("POST", "/auth/"+op, func(c *httpx.C) (any, error) {
			if !isInit {
				ip := c.ClientIP()
				if wait, blocked := lim.Check(ip, c.Now); blocked {
					c.Header("Retry-After", strconv.Itoa(wait))
					return nil, errs.TooManyRequests("尝试次数过多，请稍后再试")
				}
				out, err := login(c, k, false)
				if err != nil {
					lim.RecordFailure(ip, c.Now)
					return nil, err
				}
				lim.Reset(ip)
				return out, nil
			}
			return login(c, k, true)
		})
	}
	store := newPairingStore()
	a.ReadOnly().Route("POST", "/auth/pair", func(c *httpx.C) (any, error) {
		ip := c.ClientIP()
		if wait, blocked := lim.Check(ip, c.Now); blocked {
			c.Header("Retry-After", strconv.Itoa(wait))
			return nil, errs.TooManyRequests("尝试次数过多，请稍后再试")
		}
		out, err := pairLogin(c, k, store)
		if err != nil {
			lim.RecordFailure(ip, c.Now)
			return nil, err
		}
		lim.Reset(ip)
		return out, nil
	})
	a.Route("POST", "/auth/logout", func(c *httpx.C) (any, error) { return logout(c, k) })
	a.Check = k.Valid
	a.Route("POST", "/auth/pairing-codes", func(c *httpx.C) (any, error) {
		return createPairingCode(c, store)
	})
	a.Route("GET", "/auth/devices", listDevices)
	a.Route("DELETE", "/auth/devices/:id", revokeDevice)
	a.Route("POST", "/auth/devices/logout-others", revokeOthers)
	a.Route("GET", "/auth/profile", profile)
	a.Route("PUT", "/auth/profile", func(c *httpx.C) (any, error) {
		b, e := httpx.Bind[struct {
			DisplayName string `json:"display_name"`
		}](c)
		if e != nil {
			return nil, e
		}
		if strings.TrimSpace(b.DisplayName) == "" {
			return nil, errs.Invalid()
		}
		if _, e = c.Q.Exec("update users set display_name=?", b.DisplayName); e != nil {
			return nil, e
		}
		return profile(c)
	})
	a.Route("POST", "/auth/password", func(c *httpx.C) (any, error) { return change(c, k) })
	a.Route("GET", "/auth/preferences", preferences)
	a.Route("PUT", "/auth/preferences", func(c *httpx.C) (any, error) {
		p, e := httpx.Bind[Preferences](c)
		if e != nil {
			return nil, e
		}
		Normalize(&p)
		if e = Validate(p); e != nil {
			return nil, e
		}
		raw, e := json.Marshal(p)
		if e != nil {
			return nil, e
		}
		_, e = c.Q.Exec("update preferences set body=?", string(raw))
		return p, e
	})
}
