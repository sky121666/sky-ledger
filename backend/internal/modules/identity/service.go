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
	if utf8.RuneCountInString(s) < 6 {
		return "", errs.Invalid()
	}
	if len(s) > 72 {
		return "", errs.BadRequest("密码长度不能超过 72 字节")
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
	name, platform, e := deviceInfo(b, c.Request.UserAgent())
	if e != nil {
		return nil, e
	}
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
	var token string
	if init {
		token, e = issue(c, k, c.Q, epoch, name, platform)
	} else {
		// Login verifies bcrypt without reserving the only SQLite writer.
		// Recheck the epoch under the owner lock before opening a session.
		e = c.DB.WithTx(c.Request.Context(), func(tx *db.Tx) error {
			version, err := lockOwner(tx)
			if err != nil {
				return err
			}
			if version != epoch {
				return errs.Unauthorized("登录信息错误")
			}
			token, err = issue(c, k, tx, epoch, name, platform)
			return err
		})
	}
	return gin.H{"user": u, "token": token}, e
}

func change(c *httpx.C, k auth.Key) (any, error) {
	b, e := httpx.Bind[passwordChange](c)
	if e != nil {
		return nil, e
	}
	if e = activeOwner(c); e != nil {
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
	var name, platform string
	e = c.Q.QueryRow("select device_name,platform from auth_sessions where id=?", auth.SessionID(c.Context)).Scan(&name, &platform)
	if e != nil {
		return nil, e
	}
	token, e := issue(c, k, c.Q, epoch+1, name, platform)
	if e != nil {
		return nil, e
	}
	return gin.H{"ok": true, "token": token}, nil
}

func issue(c *httpx.C, k auth.Key, q db.Query, epoch int64, name, platform string) (string, error) {
	auth.BindSessionWriter(c.Context, q, name, platform, c.OnCommit)
	return k.Issue(c.Context, epoch)
}
