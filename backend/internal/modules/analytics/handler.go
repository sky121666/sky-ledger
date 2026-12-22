package analytics

import (
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

func parsePeriod(c *httpx.C) (period, error) {
	p := period{kind: c.DefaultQuery("period", "month"), layout: "2006-01"}
	switch p.kind {
	case "year":
		p.layout = "2006"
	case "month":
	default:
		return p, errs.Invalid()
	}
	p.value = c.DefaultQuery("value", c.Now.Format(p.layout))
	var e error
	p.start, e = httpx.Date(p.value, p.layout)
	return p, e
}

var extraRoutes []func(httpx.API)

func addAnalyticsRoutes(fn func(httpx.API)) {
	extraRoutes = append(extraRoutes, fn)
}

func Register(a httpx.API) {
	for _, register := range extraRoutes {
		register(a)
	}
	for _, op := range []string{"overview", "categories", "trend", "net-worth-history", "tags"} {
		a.Route("GET", "/analytics/"+op, func(c *httpx.C) (any, error) {
			p, e := parsePeriod(c)
			if e != nil {
				return nil, e
			}
			switch op {
			case "categories":
				return Categories(c.Q, p.value, c.DefaultQuery("type", "expense"))
			case "tags":
				return TagStats(c.Q, p.value, c.DefaultQuery("type", "expense"))
			case "net-worth-history":
				return NetWorthHistory(c.Q, p)
			case "trend":
				n := p.start.AddDate(0, 1, -1).Day()
				if p.kind == "year" {
					n = 12
				}
				return httpx.Items(Trend(c.Q, p.start, n, p.kind == "year"))
			}
			m, e := Summarize(c.Q, p.value)
			if e != nil {
				return nil, e
			}
			prev, e := totals(c.Q, p.previous())
			return Overview{m, p.kind, p.value, prev.IncomeCents, prev.ExpenseCents}, e
		})
	}
}
