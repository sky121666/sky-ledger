package identity

import (
	"golang.org/x/crypto/bcrypt"
	"personal-ledger/internal/modules/catalog"
	"personal-ledger/internal/platform/auth"
	. "personal-ledger/internal/platform/httpx"
	"strings"
	"unicode/utf8"
)

const defaults = `{"theme":"stone","color_mode":"light","accent":"emerald","brand_mode":"both","brand_title":"个人账本","nav_mode":"top","hide_amounts":false,"bento_widgets":["monthly_flow","budget","spending","recent","net_worth","accounts"]}`

func Validate(m M) {
	for k, v := range map[string]string{"theme": "zinc stone", "color_mode": "dark light system", "accent": "emerald indigo mono", "brand_mode": "both icon text", "nav_mode": "top rail"} {
		Require(In(Str(m[k]), v))
	}
	title := Str(m["brand_title"])
	Require(strings.TrimSpace(title) != "" && utf8.RuneCountInString(title) <= 24)
	_, ok := m["hide_amounts"].(bool)
	Require(ok)
	w, ok := m["bento_widgets"].([]any)
	Require(ok)
	for _, v := range w {
		Require(In(Str(v), "monthly_flow budget spending recent net_worth accounts inventory_alerts liabilities_due"))
	}
}
func profile(c *C) any { return c.One("select id,username,display_name,created_at from users") }
func hash(s string) string {
	Require(utf8.RuneCountInString(s) >= 6 && len(s) <= 72)
	b, e := bcrypt.GenerateFromPassword([]byte(s), bcrypt.DefaultCost)
	Check(e)
	return string(b)
}
func verify(c *C, s string) {
	if bcrypt.CompareHashAndPassword([]byte(Str(c.GetRow("users", 1)["password"])), []byte(s)) != nil {
		Fail(401, "登录信息错误")
	}
}
func Register(a API, k auth.Key) {
	initialized := func(c *C) bool { return len(c.Rows("select id from users")) > 0 }
	a.Route("GET", "/health", func(c *C) any {
		return M{"status": "ok", "version": "2.0.0", "schema_version": 1, "initialized": initialized(c)}
	})
	a.Route("GET", "/auth/status", func(c *C) any {
		var u any
		if k.Valid(c) {
			u = profile(c)
		}
		return M{"initialized": initialized(c), "authenticated": u != nil, "user": u}
	})
	for _, op := range []string{"login", "init"} {
		a.Route("POST", "/auth/"+op, func(c *C) any {
			u, p := strings.TrimSpace(Str(c.B["username"])), Str(c.B["password"])
			if op == "init" {
				if initialized(c) {
					Fail(409, "已初始化")
				}
				Require(u != "")
				c.Exec("insert into users(id,username,display_name,password,created_at) values(1,?,?,?,?)", u, u, hash(p), c.Stamp())
				catalog.Seed(c)
				c.Exec("insert into preferences values(1,?)", defaults)
				c.StatusCode = 201
			} else {
				if !initialized(c) || u != c.GetRow("users", 1)["username"] {
					Fail(401, "登录信息错误")
				}
				verify(c, p)
			}
			return M{"user": profile(c), "token": k.Issue(c)}
		})
	}
	a.Route("POST", "/auth/logout", func(c *C) any { auth.Set(c, "", -1); return OK() })
	a.Check = k.Valid
	a.Route("GET", "/auth/profile", profile)
	a.Route("PUT", "/auth/profile", func(c *C) any {
		Require(strings.TrimSpace(Str(c.B["display_name"])) != "")
		c.Save("users", 1, c.B, "display_name")
		return profile(c)
	})
	a.Route("POST", "/auth/password", func(c *C) any {
		verify(c, Str(c.B["current_password"]))
		c.Exec("update users set password=?,epoch=epoch+1", hash(Str(c.B["new_password"])))
		k.Issue(c)
		return OK()
	})
	a.Route("GET", "/auth/preferences", func(c *C) any { return Decode(Str(c.GetRow("preferences", 1)["body"])) })
	a.Route("PUT", "/auth/preferences", func(c *C) any { Validate(c.B); c.Exec("update preferences set body=?", JSON(c.B)); return c.B })
}
