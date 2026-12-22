package ledger

import (
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

func init() {
	addLedgerChangeGuard(guardSplits)
	addFeatureRoutes(func(a httpx.API) {
		const path = "/transactions/:id/splits"
		a.Route("GET", "/splits", splitOptions)
		a.Route("GET", path, func(c *httpx.C) (any, error) { return loadSplits(c.Q, c.ID) })
		a.Route("PUT", path, func(c *httpx.C) (any, error) {
			req, err := httpx.Bind[struct {
				splitVersion
				Items []SplitItem `json:"items"`
			}](c)
			if err != nil {
				return nil, err
			}
			d, err := lockSplits(c.Q, c.ID, req.splitVersion)
			if err != nil {
				return nil, err
			}
			return replaceSplits(c, d, req.Items, false)
		})
		a.Route("DELETE", path, func(c *httpx.C) (any, error) {
			version, err := httpx.Bind[splitVersion](c)
			if err != nil {
				return nil, err
			}
			d, err := lockSplits(c.Q, c.ID, version)
			if err != nil {
				return nil, err
			}
			if len(d.Items) == 0 {
				return d, nil
			}
			return writeSplits(c, d, []SplitItem{})
		})
	})
}

type splitOption struct {
	Transaction
	SplitCount int64 `json:"split_count"`
}

func splitOptions(c *httpx.C) (any, error) {
	p, err := c.Page(20)
	if err != nil {
		return nil, err
	}
	where, args, err := filter(c)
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
	stmt := `select x.*,(select count(*) from transaction_splits s where s.transaction_id=x.id) split_count from (` + Select + where + Order + "limit ? offset ?) x order by x.occurred_on desc,x.id desc"
	items, err := db.Select[splitOption](c.Q, stmt, append(args, p.Size, p.Offset())...)
	return struct {
		httpx.Page
		Items []splitOption `json:"items"`
	}{p, items}, err
}
