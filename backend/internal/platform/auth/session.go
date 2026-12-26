package auth

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"strconv"
	"strings"
	"time"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"

	"github.com/gin-gonic/gin"
	"github.com/golang-jwt/jwt/v5"
)

const (
	SessionSeconds = 30 * 86400
	sessionKey     = "auth.ownerSession"
)

type ownerSession struct {
	id     int64
	hash   string
	epoch  int64
	active string
}

func tokenHash(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

// Never show stale sessions after a restart with a newly generated signing key.
func (k Key) keyTag() string {
	mac := hmac.New(sha256.New, []byte(k))
	mac.Write([]byte("sky-ledger:session-key-id:v1"))
	return hex.EncodeToString(mac.Sum(nil))
}

func (k Key) Valid(c *gin.Context, ro db.Query) error {
	invalid := errs.Unauthorized("请先登录")
	s, _ := c.Cookie(Cookie)
	if h := c.GetHeader("Authorization"); h != "" {
		var ok bool
		s, ok = strings.CutPrefix(h, "Bearer ")
		if !ok {
			return invalid
		}
	} else if t := strings.TrimSpace(c.GetHeader("X-Sky-Token")); t != "" {
		s = t
	}
	claims := new(jwt.RegisteredClaims)
	t, e := jwt.ParseWithClaims(s, claims, func(*jwt.Token) (any, error) { return []byte(k), nil },
		jwt.WithValidMethods([]string{"HS256"}), jwt.WithExpirationRequired())
	if e != nil || !t.Valid || claims.ID == "" {
		return invalid
	}
	epoch, err := strconv.ParseInt(claims.Subject, 10, 64)
	if err != nil {
		return invalid
	}
	session := ownerSession{hash: tokenHash(s), epoch: epoch}
	if err = session.lookup(c, ro); err != nil {
		return err
	}
	c.Set(sessionKey, session)
	return nil
}

func (s *ownerSession) lookup(c *gin.Context, q db.Query) error {
	err := q.QueryRowContext(c.Request.Context(), `select s.id,s.last_active_at from auth_sessions s
		join users u on u.id=s.user_id and u.epoch=s.epoch
		where s.token_hash=? and s.epoch=? and s.expires_at>?`,
		s.hash, s.epoch, nowUTC()).Scan(&s.id, &s.active)
	if errors.Is(err, sql.ErrNoRows) {
		return errs.Unauthorized("请先登录")
	}
	return err
}

func sessionOf(c *gin.Context) ownerSession {
	v, _ := c.Get(sessionKey)
	s, _ := v.(ownerSession)
	return s
}

// SessionID returns zero for public requests and separate book-member credentials.
func SessionID(c *gin.Context) int64 { return sessionOf(c).id }

// Recheck runs after the body has been read and any writer wait has finished.
// q must be the identity database (the current transaction for a same-DB write).
func Recheck(c *gin.Context, q db.Query) error {
	s := sessionOf(c)
	if s.id == 0 {
		return nil
	}
	return s.lookup(c, q)
}

func nowUTC() string { return time.Now().UTC().Format(time.RFC3339) }

func (k Key) sign(epoch int64, expires time.Time) (string, error) {
	t := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.RegisteredClaims{
		ID:        rand.Text(),
		Subject:   strconv.FormatInt(epoch, 10),
		ExpiresAt: jwt.NewNumericDate(expires),
	})
	return t.SignedString([]byte(k))
}

type sessionWriter struct {
	q              db.Query
	name, platform string
	afterCommit    func(func())
}

// BindSessionWriter supplies the already-open identity transaction to Issue.
// Never open a nested writer while the request owns the SQLite transaction.
func BindSessionWriter(c *gin.Context, q db.Query, name, platform string, afterCommit func(func())) {
	c.Set("auth.sessionWriter", sessionWriter{q, name, platform, afterCommit})
}

// Issue persists a fingerprint and publishes the cookie only after commit.
// An unbound caller must not get an unregistered bearer token.
func (k Key) Issue(c *gin.Context, epoch int64) (string, error) {
	v, _ := c.Get("auth.sessionWriter")
	writer, ok := v.(sessionWriter)
	if !ok || writer.q == nil || writer.afterCommit == nil {
		return "", errs.Internal("登录会话缺少事务")
	}
	c.Set("auth.sessionWriter", nil)
	q := writer.q
	now := time.Now().UTC()
	expires := now.Add(SessionSeconds * time.Second)
	token, err := k.sign(epoch, expires)
	if err != nil {
		return "", err
	}
	tag := k.keyTag()
	if _, err = q.Exec("delete from auth_sessions where expires_at<=? or epoch<>? or key_tag<>?",
		now.Format(time.RFC3339), epoch, tag); err != nil {
		return "", err
	}
	stamp := activityStamp(now)
	_, err = q.Exec(`insert into auth_sessions
		(user_id,epoch,token_hash,key_tag,device_name,platform,created_at,last_active_at,expires_at)
		values(1,?,?,?,?,?,?,?,?)`, epoch, tokenHash(token), tag, writer.name, writer.platform, stamp, stamp, expires.Format(time.RFC3339))
	if err != nil {
		return "", err
	}
	writer.afterCommit(func() {
		c.Header("Cache-Control", "no-store")
		Set(c, token, SessionSeconds)
	})
	return token, nil
}
