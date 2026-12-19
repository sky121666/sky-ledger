package auth

import (
	"github.com/golang-jwt/jwt/v5"
	"net/http"
	. "personal-ledger/internal/platform/httpx"
	"strconv"
	"strings"
	"time"
)

type Key string

const Cookie = "ledger_session"

func (k Key) Valid(c *C) bool {
	s, _ := c.Cookie(Cookie)
	if h := c.GetHeader("Authorization"); h != "" {
		s = strings.TrimPrefix(h, "Bearer ")
	}
	t, e := jwt.Parse(s, func(*jwt.Token) (any, error) { return []byte(k), nil }, jwt.WithValidMethods([]string{"HS256"}), jwt.WithExpirationRequired())
	if e != nil || !t.Valid {
		return false
	}
	sub, e := t.Claims.GetSubject()
	return e == nil && len(c.Rows("SELECT id FROM users WHERE cast(epoch as text)=?", sub)) == 1
}
func Set(c *C, s string, age int) {
	c.SetSameSite(http.SameSiteLaxMode)
	c.SetCookie(Cookie, s, age, "", "", c.Request.TLS != nil, true)
}
func (k Key) Issue(c *C) string {
	t := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.RegisteredClaims{Subject: strconv.FormatInt(Num(c.GetRow("users", 1)["epoch"]), 10), ExpiresAt: jwt.NewNumericDate(c.Now.Add(30 * 24 * time.Hour))})
	s, e := t.SignedString([]byte(k))
	Check(e)
	Set(c, s, 30*86400)
	return s
}
