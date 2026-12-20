package auth

import (
	"net/http"
	"strconv"
	"strings"
	"time"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"

	"github.com/gin-gonic/gin"
	"github.com/golang-jwt/jwt/v5"
)

type Key string

const Cookie = "ledger_session"

func (k Key) Valid(c *gin.Context, ro db.Query) error {
	invalid := errs.Unauthorized("请先登录")
	s, _ := c.Cookie(Cookie)
	if h := c.GetHeader("Authorization"); h != "" {
		var ok bool
		s, ok = strings.CutPrefix(h, "Bearer ")
		if !ok {
			return invalid
		}
	}
	claims := new(jwt.RegisteredClaims)
	t, e := jwt.ParseWithClaims(s, claims, func(*jwt.Token) (any, error) { return []byte(k), nil }, jwt.WithValidMethods([]string{"HS256"}), jwt.WithExpirationRequired())
	if e != nil || !t.Valid {
		return invalid
	}
	var valid bool
	if e = ro.QueryRowContext(c.Request.Context(), "select exists(select 1 from users where cast(epoch as text)=?)", claims.Subject).Scan(&valid); e != nil {
		return e
	}
	if !valid {
		return invalid
	}
	return nil
}

func Set(c *gin.Context, s string, age int) {
	c.SetSameSite(http.SameSiteLaxMode)
	secure := c.Request.TLS != nil || strings.EqualFold(c.GetHeader("X-Forwarded-Proto"), "https")
	c.SetCookie(Cookie, s, age, "/", "", secure, true)
}

func (k Key) Issue(c *gin.Context, epoch int64) (string, error) {
	t := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.RegisteredClaims{Subject: strconv.FormatInt(epoch, 10), ExpiresAt: jwt.NewNumericDate(time.Now().Add(30 * 24 * time.Hour))})
	s, e := t.SignedString([]byte(k))
	if e == nil {
		Set(c, s, 30*86400)
	}
	return s, e
}
