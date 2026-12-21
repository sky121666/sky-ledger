package auth

import (
	"net"
	"net/http"
	"net/netip"
	"strconv"
	"strings"
	"sync"
	"time"

	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"

	"github.com/gin-gonic/gin"
	"github.com/golang-jwt/jwt/v5"
)

type Key string

const Cookie = "ledger_session"

var (
	proxyMu        sync.RWMutex
	trustedProxies = []netip.Prefix{
		netip.MustParsePrefix("127.0.0.1/32"),
		netip.MustParsePrefix("::1/128"),
	}
)

// SetTrustedProxies configures the CIDR or IP list allowed to supply X-Forwarded-Proto.
func SetTrustedProxies(raw []string) {
	parsed := make([]netip.Prefix, 0, len(raw))
	for _, entry := range raw {
		entry = strings.TrimSpace(entry)
		if entry == "" {
			continue
		}
		if p, err := netip.ParsePrefix(entry); err == nil {
			parsed = append(parsed, p.Masked())
			continue
		}
		if addr, err := netip.ParseAddr(entry); err == nil {
			addr = addr.Unmap()
			parsed = append(parsed, netip.PrefixFrom(addr, addr.BitLen()))
		}
	}
	proxyMu.Lock()
	trustedProxies = parsed
	proxyMu.Unlock()
}

func isTrustedRemote(remoteAddr string) bool {
	host := remoteAddr
	if h, _, err := net.SplitHostPort(remoteAddr); err == nil {
		host = h
	}
	addr, err := netip.ParseAddr(host)
	if err != nil {
		return false
	}
	addr = addr.Unmap()
	proxyMu.RLock()
	defer proxyMu.RUnlock()
	for _, p := range trustedProxies {
		if p.Contains(addr) {
			return true
		}
	}
	return false
}

// IsLoopbackRemote reports whether the peer address is loopback (used to allow local container health checks).
func IsLoopbackRemote(remoteAddr string) bool {
	host := remoteAddr
	if h, _, err := net.SplitHostPort(remoteAddr); err == nil {
		host = h
	}
	addr, err := netip.ParseAddr(host)
	if err != nil {
		return false
	}
	return addr.Unmap().IsLoopback()
}

// IsHTTPS reports whether the request arrived over TLS or via a trusted HTTPS reverse proxy.
func IsHTTPS(c *gin.Context) bool {
	if c.Request.TLS != nil {
		return true
	}
	return isTrustedRemote(c.Request.RemoteAddr) && strings.EqualFold(c.GetHeader("X-Forwarded-Proto"), "https")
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
	c.SetCookie(Cookie, s, age, "/", "", IsHTTPS(c), true)
}

func (k Key) Issue(c *gin.Context, epoch int64) (string, error) {
	t := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.RegisteredClaims{Subject: strconv.FormatInt(epoch, 10), ExpiresAt: jwt.NewNumericDate(time.Now().Add(30 * 24 * time.Hour))})
	s, e := t.SignedString([]byte(k))
	if e == nil {
		Set(c, s, 30*86400)
	}
	return s, e
}
