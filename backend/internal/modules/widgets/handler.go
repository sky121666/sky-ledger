package widgets

import (
	"sky-ledger/internal/platform/httpx"
)

func Register(a httpx.API) {
	a.Route("GET", "/widgets/bundle", func(c *httpx.C) (any, error) {
		v, e := c.Month()
		if e != nil {
			return nil, e
		}
		return snapshot(c, v)
	})
}
