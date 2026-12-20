package ai

import (
	"net/url"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

const providers = "select * from providers order by is_default desc,id"

func get(q db.Query, id int64) (Provider, error) {
	return db.One[Provider](q, "select * from providers where id=?", id)
}

func save(c *httpx.C) (any, error) {
	b, e := httpx.Bind[httpx.Patch](c)
	if e != nil {
		return nil, e
	}
	if string(b["is_default"]) == "true" {
		if _, e = c.Q.Exec("update providers set is_default=0"); e != nil {
			return nil, e
		}
	}
	if c.ID > 0 && string(b["api_key"]) == `""` {
		delete(b, "api_key")
	}
	id, e := b.Save(c.Q, "providers", c.ID, "name base_url model api_key is_default allow_data_upload allow_private_ip")
	if e != nil {
		return nil, e
	}
	r, e := get(c.Q, id)
	if e != nil {
		return nil, e
	}
	u, e := url.Parse(r.BaseURL)
	if e != nil || !httpx.In(u.Scheme, "https http") || u.Host == "" || u.User != nil {
		return nil, errs.Invalid()
	}
	r.redact()
	return r, nil
}
