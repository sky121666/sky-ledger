package ai

import (
	"net/url"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

const providers = "select * from providers order by is_default desc,is_vision desc,id"

func selectProvider(q db.Query, needVision bool) (Provider, bool, error) {
	if needVision {
		rows, err := db.Select[Provider](q, "select * from providers where is_vision=1 order by id limit 1")
		if err != nil {
			return Provider{}, false, err
		}
		if len(rows) > 0 {
			return rows[0], true, nil
		}
	}
	rows, err := db.Select[Provider](q, "select * from providers where is_default=1 order by id limit 1")
	if err != nil {
		return Provider{}, false, err
	}
	if len(rows) == 0 {
		return Provider{}, false, nil
	}
	return rows[0], true, nil
}

func get(q db.Query, id int64) (Provider, error) {
	p, e := db.One[Provider](q, "select * from providers where id=?", id)
	if e != nil {
		return p, e
	}
	if e = decryptProvider(q, &p); e != nil {
		return Provider{}, e
	}
	return p, nil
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
	if string(b["is_vision"]) == "true" {
		if _, e = c.Q.Exec("update providers set is_vision=0"); e != nil {
			return nil, e
		}
	}
	if rawKey, ok := b["api_key"]; ok {
		if c.ID > 0 && string(rawKey) == `""` {
			delete(b, "api_key")
		} else {
			var plain string
			if b.Decode("api_key", &plain) != nil {
				return nil, errs.Invalid()
			}
			enc, err := encryptProviderKey(c.Q, plain)
			if err != nil {
				return nil, err
			}
			if err = b.Set("api_key", enc); err != nil {
				return nil, err
			}
		}
	}
	id, e := b.Save(c.Q, "providers", c.ID, "name base_url model api_key is_default is_vision allow_data_upload allow_private_ip")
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
