package splits

import (
	"sky-ledger/internal/modules/ledger/model"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

type Deps struct {
	Get    func(db.Query, int64) (model.Transaction, error)
	Touch  func(*httpx.C, model.Transaction) (model.Transaction, error)
	Filter func(*httpx.C) (string, []any, error)
	Select string
	Order  string
}

func Register(a httpx.API, d Deps) {
	h := handler{d: d}
	const path = "/transactions/:id/splits"
	a.Route("GET", "/splits", h.splitOptions)
	a.Route("GET", path, func(c *httpx.C) (any, error) { return h.loadSplits(c.Q, c.ID) })
	a.Route("PUT", path, func(c *httpx.C) (any, error) {
		req, err := httpx.Bind[struct {
			splitVersion
			Items []SplitItem `json:"items"`
		}](c)
		if err != nil {
			return nil, err
		}
		d, err := h.lockSplits(c.Q, c.ID, req.splitVersion)
		if err != nil {
			return nil, err
		}
		return h.replaceSplits(c, d, req.Items, false)
	})
	a.Route("DELETE", path, func(c *httpx.C) (any, error) {
		version, err := httpx.Bind[splitVersion](c)
		if err != nil {
			return nil, err
		}
		d, err := h.lockSplits(c.Q, c.ID, version)
		if err != nil {
			return nil, err
		}
		if len(d.Items) == 0 {
			return d, nil
		}
		return h.writeSplits(c, d, []SplitItem{})
	})
}

type handler struct {
	d Deps
}

type splitOption struct {
	model.Transaction
	SplitCount int64 `json:"split_count"`
}

func (h handler) splitOptions(c *httpx.C) (any, error) {
	p, err := c.Page(20)
	if err != nil {
		return nil, err
	}
	where, args, err := h.d.Filter(c)
	if err != nil {
		return nil, err
	}
	where += " and t.type in ('expense','income') and t.refund_of_id is null and t.amount_cents>=2"
	switch c.Query("split_only") {
	case "1":
		where += " and exists(select 1 from transaction_splits s where s.transaction_id=t.id)"
	case "", "0":
	default:
		return nil, errs.Invalid()
	}
	if err = c.Q.QueryRow("select count(*) from transactions t"+where, args...).Scan(&p.Total); err != nil {
		return nil, err
	}
	stmt := `select x.*,(select count(*) from transaction_splits s where s.transaction_id=x.id) split_count from (` + h.d.Select + where + h.d.Order + "limit ? offset ?) x order by x.occurred_on desc,x.id desc"
	items, err := db.Select[splitOption](c.Q, stmt, append(args, p.Size, p.Offset())...)
	return struct {
		httpx.Page
		Items []splitOption `json:"items"`
	}{p, items}, err
}
