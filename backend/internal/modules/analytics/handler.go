package analytics

import (
	"strconv"
	"time"

	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

func parsePeriod(c *httpx.C) (period, error) {
	p := period{kind: c.DefaultQuery("period", "month")}
	var e error
	layout := "2006-01"
	switch p.kind {
	case "custom":
		p.start, e = httpx.Date(c.Query("start"), time.DateOnly)
		if e != nil || p.start.Year() == 0 {
			return p, errs.Invalid()
		}
		p.end, e = httpx.Date(c.Query("end"), time.DateOnly)
		if e != nil || p.end.Before(p.start) || p.spanDays() > 366 {
			return p, errs.Invalid()
		}
		p.value = p.startISO() + "~" + p.endISO()
		return p, nil
	case "year":
		layout = "2006"
	case "month":
	default:
		return p, errs.Invalid()
	}
	p.value = c.DefaultQuery("value", c.Now.Format(layout))
	p.start, e = httpx.Date(p.value, layout)
	p.end = p.calendarEnd()
	return p, e
}

func categoryTrendHandler(c *httpx.C) (any, error) {
	id, e := strconv.ParseInt(c.Query("category_id"), 10, 64)
	if e != nil {
		return nil, errs.Invalid()
	}
	months, e := strconv.Atoi(c.DefaultQuery("months", "6"))
	if e != nil {
		return nil, errs.Invalid()
	}
	end, e := httpx.Date(c.DefaultQuery("end_month", c.Now.Format("2006-01")), "2006-01")
	if e != nil || end.Year() == 0 {
		return nil, errs.Invalid()
	}
	return CategoryTrend(c.Q, id, c.DefaultQuery("type", "expense"), months, end)
}

type customMeta struct {
	Period string `json:"period,omitempty"`
	Value  string `json:"value,omitempty"`
}

var extraRoutes []func(httpx.API)

func addAnalyticsRoutes(fn func(httpx.API)) {
	extraRoutes = append(extraRoutes, fn)
}

func Register(a httpx.API) {
	for _, register := range extraRoutes {
		register(a)
	}
	a.Route("GET", "/analytics/category-trend", categoryTrendHandler)
	for _, op := range []string{"overview", "categories", "trend", "net-worth-history", "tags"} {
		a.Route("GET", "/analytics/"+op, func(c *httpx.C) (any, error) {
			p, e := parsePeriod(c)
			if e != nil {
				return nil, e
			}
			var meta customMeta
			if p.kind == "custom" {
				meta = customMeta{p.kind, p.value}
			}
			start, end := p.startISO(), p.endISO()
			typ := c.DefaultQuery("type", "expense")
			switch op {
			case "categories":
				b, e := CategoriesRange(c.Q, start, end, typ)
				return struct {
					customMeta
					Breakdown
				}{meta, b}, e
			case "tags":
				b, e := TagStatsRange(c.Q, start, end, typ)
				return struct {
					customMeta
					TagBreakdown
				}{meta, b}, e
			case "net-worth-history":
				return NetWorthHistory(c.Q, p)
			case "trend":
				points, e := TrendRange(c.Q, p.start, p.end)
				return struct {
					customMeta
					Items []Point `json:"items"`
				}{meta, points}, e
			}
			m, e := SummarizeRange(c.Q, start, end)
			if e != nil {
				return nil, e
			}
			prevStart, prevEnd := p.prevRange()
			prev, e := totalsRange(c.Q, prevStart, prevEnd)
			return Overview{m, p.kind, p.value, prev.IncomeCents, prev.ExpenseCents}, e
		})
	}
}
