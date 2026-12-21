package identity

import (
	"encoding/json"
	"strings"
	"unicode/utf8"

	"sky-ledger/internal/modules/catalog"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

func initialized(q db.Query) (bool, error) {
	var ok bool
	e := q.QueryRow("select exists(select 1 from users)").Scan(&ok)
	return ok, e
}

func profile(c *httpx.C) (any, error) {
	return db.One[Profile](c.Q, "select id,username,display_name,created_at from users")
}

func seed(c *httpx.C, b credentials) error {
	ok, e := initialized(c.Q)
	if e != nil {
		return e
	}
	if ok {
		return errs.Conflict("已初始化")
	}
	if b.Username == "" {
		return errs.Invalid()
	}
	h, e := hash(b.Password)
	if e != nil {
		return e
	}
	if _, e = c.Q.Exec("insert into users(id,username,display_name,password,created_at) values(1,?,?,?,?)", b.Username, b.Username, h, c.Stamp()); e != nil {
		return e
	}
	if e = catalog.Seed(c.Q); e != nil {
		return e
	}
	prefRaw := defaults
	if title := strings.TrimSpace(b.BrandTitle); title != "" {
		if utf8.RuneCountInString(title) > 24 {
			return errs.Invalid()
		}
		var p Preferences
		if e = json.Unmarshal([]byte(defaults), &p); e != nil {
			return e
		}
		p.BrandTitle = title
		if e = Validate(p); e != nil {
			return e
		}
		encoded, err := json.Marshal(p)
		if err != nil {
			return err
		}
		prefRaw = string(encoded)
	}
	_, e = c.Q.Exec("insert into preferences values(1,?)", prefRaw)
	return e
}

func preferences(c *httpx.C) (any, error) {
	var raw string
	if e := c.Q.QueryRow("select body from preferences").Scan(&raw); e != nil {
		return nil, e
	}
	var p Preferences
	if e := json.Unmarshal([]byte(raw), &p); e != nil {
		return nil, e
	}
	Normalize(&p)
	return p, nil
}
