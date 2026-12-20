package identity

import (
	"database/sql"
	"strings"
	"unicode/utf8"

	"sky-ledger/internal/platform/auth"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"

	"github.com/gin-gonic/gin"
	"golang.org/x/crypto/bcrypt"
)

func hash(s string) (string, error) {
	if utf8.RuneCountInString(s) < 6 || len(s) > 72 {
		return "", errs.Invalid()
	}
	b, e := bcrypt.GenerateFromPassword([]byte(s), bcrypt.DefaultCost)
	return string(b), e
}

func verify(q db.Query, user *string, p string) (int64, error) {
	var name, h string
	var epoch int64
	e := q.QueryRow("select username,password,epoch from users").Scan(&name, &h, &epoch)
	if e != nil && e != sql.ErrNoRows {
		return 0, e
	}
	if e != nil || user != nil && name != *user || bcrypt.CompareHashAndPassword([]byte(h), []byte(p)) != nil {
		return 0, errs.Unauthorized("登录信息错误")
	}
	return epoch, nil
}

func login(c *httpx.C, k auth.Key, init bool) (any, error) {
	b, e := httpx.Bind[credentials](c)
	if e != nil {
		return nil, e
	}
	b.Username = strings.TrimSpace(b.Username)
	var epoch int64
	if init {
		e = seed(c, b)
		c.StatusCode = 201
	} else {
		epoch, e = verify(c.Q, &b.Username, b.Password)
	}
	if e != nil {
		return nil, e
	}
	u, e := profile(c)
	if e != nil {
		return nil, e
	}
	token, e := k.Issue(c.Context, epoch)
	return gin.H{"user": u, "token": token}, e
}

func change(c *httpx.C, k auth.Key) (any, error) {
	b, e := httpx.Bind[passwordChange](c)
	if e != nil {
		return nil, e
	}
	epoch, e := verify(c.Q, nil, b.CurrentPassword)
	if e != nil {
		return nil, e
	}
	h, e := hash(b.NewPassword)
	if e != nil {
		return nil, e
	}
	if _, e = c.Q.Exec("update users set password=?,epoch=epoch+1", h); e != nil {
		return nil, e
	}
	token, e := k.Issue(c.Context, epoch+1)
	if e != nil {
		return nil, e
	}
	return gin.H{"ok": true, "token": token}, nil
}
