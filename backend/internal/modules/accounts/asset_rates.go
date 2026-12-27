package accounts

import (
	"regexp"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"

	"github.com/gin-gonic/gin"
)

const baseCurrency = "CNY"

type Quote struct {
	Currency string `json:"currency"`
	RateE8   int64  `json:"rate_e8"`
	RateOn   string `json:"rate_on"`
	Source   string `json:"source"`
}

type rateInput struct {
	Quote
	Version int64 `json:"version"`
}

type assetRate struct {
	ID int64 `json:"id"`
	rateInput
}

var currencyCode = regexp.MustCompile("^[A-Z]{3}$")

func assetText(v string, limit int) bool {
	return v != "" && strings.TrimSpace(v) == v && utf8.RuneCountInString(v) <= limit && strings.IndexFunc(v, unicode.IsControl) < 0
}

func (r Quote) valid() bool {
	_, err := httpx.Date(r.RateOn, time.DateOnly)
	return err == nil && currencyCode.MatchString(r.Currency) && r.Currency != baseCurrency &&
		r.RateE8 > 0 && r.RateE8 <= assetMax && assetText(r.Source, 80)
}

func assetRates(q db.Query) ([]assetRate, error) {
	return db.Select[assetRate](q, "select * from asset_rates order by rate_on desc,id desc")
}

func registerAssetReads(a httpx.API) {
	a.Route("GET", "/assets", readAssets)
	a.Route("GET", "/rates/live", liveRates)
	a.Route("GET", "/assets/rates", func(c *httpx.C) (any, error) {
		r, e := assetRates(c.Q)
		return gin.H{"base_currency": baseCurrency, "items": r}, e
	})
	a.Writes("/assets/rates", saveRate)
	a.Route("DELETE", "/assets/rates/:id", func(c *httpx.C) (any, error) {
		v, e := httpx.Positive(c.Query("version"))
		if e != nil {
			return nil, e
		}
		result, e := c.Q.Exec("delete from asset_rates where id=? and version=?", c.ID, v)
		if e != nil {
			return nil, e
		}
		if n, e := result.RowsAffected(); e != nil || n != 1 {
			return nil, staleAssets()
		}
		return httpx.OK()
	})
}

func staleAssets() error { return errs.Conflict("资产记录或汇率已变化，请刷新后重试") }

func saveRate(c *httpx.C) (any, error) {
	b, e := httpx.Bind[rateInput](c)
	if e != nil {
		return nil, e
	}
	b.Currency = strings.ToUpper(strings.TrimSpace(b.Currency))
	b.Source = strings.TrimSpace(b.Source)
	if !b.valid() || b.Version < 0 || b.Version >= assetMax || (c.ID == 0) != (b.Version == 0) {
		return nil, errs.Invalid()
	}
	id := c.ID
	if id == 0 {
		id, e = db.Insert(c.Q, `insert into asset_rates(currency,rate_e8,rate_on,source,version) values(?,?,?,?,1)`,
			b.Currency, b.RateE8, b.RateOn, b.Source)
		if e != nil {
			return nil, e
		}
	} else {
		result, e := c.Q.Exec(`update asset_rates set currency=?,rate_e8=?,rate_on=?,source=?,version=version+1 where id=? and version=?`,
			b.Currency, b.RateE8, b.RateOn, b.Source, id, b.Version)
		if e != nil {
			return nil, e
		}
		if n, e := result.RowsAffected(); e != nil || n != 1 {
			return nil, staleAssets()
		}
	}
	b.Version++
	return assetRate{id, b}, nil
}

func lockRate(q db.Query, id, version int64) (Quote, error) {
	if id <= 0 || version <= 0 {
		return Quote{}, errs.Invalid()
	}
	sql := "select * from asset_rates where id=?"
	if db.IsPostgres(q) {
		sql += " for update"
	}
	r, e := db.One[assetRate](q, sql, id)
	if e != nil {
		return Quote{}, e
	}
	if r.Version != version {
		return Quote{}, staleAssets()
	}
	return r.Quote, nil
}
