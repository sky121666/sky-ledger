package serverapp

import (
	"database/sql"
	"encoding/json"
	"errors"
	"strconv"
	"strings"
	"time"

	"sky-ledger/internal/modules/identity"
	"sky-ledger/internal/modules/ledger"
	"sky-ledger/internal/platform/auth"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"

	"github.com/gin-gonic/gin"
)

const (
	memberContextKey = "books.member"
	bookReleaseKey   = "books.release"
)

type memberAccess struct {
	User identity.Profile
	Book book
	hash string
}

func memberOf(c *gin.Context) *memberAccess {
	v, _ := c.Get(memberContextKey)
	m, _ := v.(*memberAccess)
	return m
}

func lookupMember(c *gin.Context, q db.Query, hash string) (*memberAccess, error) {
	m := &memberAccess{hash: hash}
	err := q.QueryRowContext(c.Request.Context(), `select m.id,m.name,m.created_at,b.id,b.name,b.kind,m.role
		from book_members m join books b on b.id=m.book_id where b.kind='family'
		and m.session_hash=? and m.expires_at>?`, hash, time.Now().UTC().Format(time.RFC3339)).
		Scan(&m.User.ID, &m.User.DisplayName, &m.User.CreatedAt, &m.Book.ID, &m.Book.Name, &m.Book.Kind, &m.Book.Role)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, errs.Unauthorized("成员会话已失效")
	}
	if err != nil {
		return nil, err
	}
	m.User.Username = "member-" + strconv.FormatInt(m.User.ID, 10)
	m.User.ID++ // owner 1 and member IDs occupy disjoint client cache scopes.
	return m, nil
}

func memberAllowed(c *gin.Context, role string) bool {
	path := strings.TrimPrefix(c.FullPath(), "/api/v1/")
	switch c.Request.Method {
	case "GET":
		switch path {
		case "books", "auth/status", "auth/preferences", "auth/profile",
			"accounts", "categories", "tags", "transactions", "templates", "recurring",
			"widgets/bundle", "net-worth", "budgets", "analytics/overview", "analytics/trend",
			"analytics/categories", "analytics/category-trend", "analytics/tags", "analytics/net-worth-history",
			"sync/status", "sync/pull":
			return true
		}
	case "POST":
		return path == "auth/logout" || role == "editor" && (path == "transactions" || path == "transactions/sync" || path == "sync/push")
	}
	return false
}

func (h *BookHub) releaseMiddleware(g *gin.Context) {
	defer func() {
		if v, ok := g.Get(bookReleaseKey); ok {
			if release, ok := v.(func()); ok && release != nil {
				release()
			}
		}
	}()
	g.Next()
}

// Only explicitly permitted paths proceed to the business handlers. In
// particular, an invalid member bearer never falls back to an owner cookie.
func (h *BookHub) guard(g *gin.Context) {
	g.Header("Cache-Control", "no-store")
	path := strings.TrimPrefix(g.FullPath(), "/api/v1/")
	switch path {
	case "health", "auth/init", "auth/login", "auth/pair", "books/join":
		return
	}
	for _, k := range []string{"Authorization", "X-Book-ID", "X-Expected-User"} {
		if values := g.Request.Header.Values(k); len(values) > 1 || len(values) == 1 && values[0] == "" {
			httpx.WriteError(g, errs.Invalid())
			return
		}
	}
	token, _ := g.Cookie(auth.Cookie)
	if s := g.GetHeader("Authorization"); s != "" {
		var ok bool
		token, ok = strings.CutPrefix(s, "Bearer ")
		if !ok {
			// Leave other schemes to the endpoint's normal token validation.
			token = ""
		}
	}
	expected := g.GetHeader("X-Expected-User")
	if !strings.HasPrefix(token, "mb_") {
		if expected != "" && expected != "1" {
			httpx.WriteError(g, errs.Unauthorized("登录身份已变化，请刷新"))
		}
		return
	}
	hash := credentialHash(token)
	m, err := lookupMember(g, h.root.RO, hash)
	if err != nil {
		var app *errs.AppError
		if errors.As(err, &app) && app.Status == 401 && (path == "auth/status" || path == "auth/logout") {
			h.memberIdentity(g, path, nil)
			return
		}
		httpx.WriteError(g, err)
		return
	}
	if expected != "" && expected != strconv.FormatInt(m.User.ID, 10) {
		httpx.WriteError(g, errs.Unauthorized("登录身份已变化，请刷新"))
		return
	}
	if id := g.GetHeader("X-Book-ID"); id != "" && id != m.Book.ID || !memberAllowed(g, m.Book.Role) {
		httpx.WriteError(g, errs.Forbidden("没有此账本或操作的权限"))
		return
	}
	if strings.HasPrefix(path, "auth/") {
		h.memberIdentity(g, path, m)
		return
	}
	g.Set(memberContextKey, m)
}

func (h *BookHub) memberIdentity(g *gin.Context, path string, m *memberAccess) {
	g.Abort()
	switch path {
	case "auth/status":
		out := gin.H{"initialized": true, "authenticated": m != nil, "user": nil,
			"db_driver": h.root.Driver(), "encryption_enabled": h.root.Vault().Enabled()}
		if m != nil {
			out["book"], out["user"] = m.Book, m.User
		}
		g.JSON(200, out)
	case "auth/logout":
		if m != nil {
			_, err := h.root.RW.ExecContext(g.Request.Context(), "delete from book_members where session_hash=?", m.hash)
			if err != nil {
				httpx.WriteError(g, err)
				return
			}
		}
		if cookie, _ := g.Cookie(auth.Cookie); strings.HasPrefix(cookie, "mb_") && (m == nil || credentialHash(cookie) == m.hash) {
			auth.Set(g, "", -1)
		}
		g.JSON(200, gin.H{"ok": true})
	case "auth/profile":
		g.JSON(200, m.User)
	case "auth/preferences":
		g.JSON(200, identity.DefaultPreferences())
	default:
		httpx.WriteError(g, errs.Forbidden("成员无权管理主用户"))
	}
}

// Re-read the live grant after the body upload and any writer queue. A
// downgrade or revocation while waiting must also block the pending write.
func (h *BookHub) recheckMember(c *httpx.C, raw []byte) error {
	previous := memberOf(c.Context)
	var q db.Query = h.root.RO
	if c.DB == h.root {
		q = c.Q
	}
	m, err := lookupMember(c.Context, q, previous.hash)
	if err != nil {
		return err
	}
	if m.Book.ID != c.BookID || !memberAllowed(c.Context, m.Book.Role) {
		return errs.Forbidden("成员权限已变化")
	}
	c.Set(memberContextKey, m)
	if m.Book.Role == "editor" {
		ledger.RequireActivePostingAccounts(c)
	}
	if c.FullPath() == "/api/v1/transactions/sync" {
		var batch struct {
			Operations []struct {
				Action string `json:"action"`
			} `json:"operations"`
		}
		if json.Unmarshal(raw, &batch) != nil || len(batch.Operations) == 0 {
			return errs.Invalid()
		}
		for _, op := range batch.Operations {
			if op.Action != "create" {
				return errs.Forbidden("成员仅可同步新增记账")
			}
		}
	}
	if c.FullPath() == "/api/v1/sync/push" {
		var batch struct {
			Operations []struct {
				EntityType string `json:"entity_type"`
				Op         string `json:"op"`
				EntityID   int64  `json:"entity_id"`
			} `json:"operations"`
		}
		if json.Unmarshal(raw, &batch) != nil || len(batch.Operations) == 0 {
			return errs.Invalid()
		}
		for _, op := range batch.Operations {
			if op.EntityType != "transactions" || op.Op != "upsert" || op.EntityID != 0 {
				return errs.Forbidden("成员仅可同步新增记账")
			}
		}
	}
	return nil
}

func (h *BookHub) authorize(c *httpx.C) error {
	if m := memberOf(c.Context); m != nil {
		c.BookID = m.Book.ID
		c.BeforeRun = h.recheckMember
		return nil
	}
	return h.key.Valid(c.Context, h.root.RO)
}

// The control plane always uses root. Only the book identifier is selected.
func (h *BookHub) management(c *httpx.C) error {
	if err := h.authorize(c); err != nil {
		return err
	}
	kind, err := h.selectBook(c)
	if err != nil {
		return err
	}
	if c.FullPath() != "/api/v1/books" && kind != "family" {
		return errs.Forbidden("仅家庭账本支持邀请成员")
	}
	return nil
}

func (h *BookHub) selectBook(c *httpx.C) (string, error) {
	if id := c.GetHeader("X-Book-ID"); id != "" {
		c.BookID = id
	}
	if c.BookID == "main" {
		return "personal", nil
	}
	var kind string
	err := h.root.RO.QueryRowContext(c.Request.Context(), "select kind from books where id=?", c.BookID).Scan(&kind)
	if errors.Is(err, sql.ErrNoRows) {
		return "", errs.NotFound("账本不存在")
	}
	return kind, err
}
