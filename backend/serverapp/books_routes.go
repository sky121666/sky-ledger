package serverapp

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"log"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"sky-ledger/internal/platform/auth"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"

	"github.com/gin-gonic/gin"
)

type book struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Kind string `json:"kind"`
	Role string `json:"role"`
}

type bookMember struct {
	ID        int64  `json:"id"`
	Name      string `json:"name"`
	Role      string `json:"role"`
	Status    string `json:"status"`
	CreatedAt string `json:"created_at"`
	ExpiresAt string `json:"expires_at"`
}

type bookName struct {
	Name string `json:"name"`
	Kind string `json:"kind"`
}

func validBookName(name string) bool {
	return name != "" && utf8.RuneCountInString(name) <= 40 && strings.IndexFunc(name, func(r rune) bool {
		return unicode.IsControl(r) || unicode.Is(unicode.Bidi_Control, r)
	}) < 0
}

func credentialHash(value string) string {
	sum := sha256.Sum256([]byte(value))
	return hex.EncodeToString(sum[:])
}

func (h *BookHub) register(a httpx.API) {
	a.Scope = nil
	a.WithLimit(4096).Route("POST", "/books/join", joinBook(auth.NewLimiter(5, 5*time.Minute)))
	a.Scope = h.management
	a.Route("GET", "/books", listBooks)
	a.Route("POST", "/books", h.create)
	a.Route("GET", "/books/members", func(c *httpx.C) (any, error) {
		return httpx.Items(db.Select[bookMember](c.Q, memberSelect+" order by id", c.Stamp(), c.BookID))
	})
	a.Route("POST", "/books/invites", inviteMember)
	a.Route("PUT", "/books/members/:id", changeMember)
	a.Route("DELETE", "/books/members/:id", revokeMember)
}

func listBooks(c *httpx.C) (any, error) {
	if access := memberOf(c.Context); access != nil {
		return gin.H{"items": []book{access.Book}, "current_id": c.BookID}, nil
	}
	items, err := db.Select[book](c.Q, "select id,name,kind,'owner' as role from books order by created_at,id")
	items = append([]book{{"main", "主账本", "personal", "owner"}}, items...)
	return gin.H{"items": items, "current_id": c.BookID}, err
}

func (h *BookHub) create(c *httpx.C) (any, error) {
	req, err := httpx.Bind[bookName](c)
	if err != nil {
		return nil, err
	}
	req.Name = strings.TrimSpace(req.Name)
	if !validBookName(req.Name) || !httpx.In(req.Kind, "personal family work other") {
		return nil, errs.Invalid()
	}
	var id [16]byte
	rand.Read(id[:])
	b := book{hex.EncodeToString(id[:]), req.Name, req.Kind, "owner"}
	if _, err = c.Q.Exec("insert into books(id,name,kind,created_at) values(?,?,?,?)", b.ID, b.Name, b.Kind, c.Stamp()); err != nil {
		return nil, err
	}
	if err = h.provision(c.Request.Context(), c.Q, b.ID); err != nil {
		return nil, err
	}
	if h.worker {
		c.OnCommit(func() {
			if _, err := h.open(h.ctx, b.ID); err != nil {
				log.Print("books: unable to start new scheduler")
			}
		})
	}
	c.StatusCode = 201
	return b, nil
}

const memberSelect = `select id,name,role,created_at,expires_at,
	case when expires_at<=? then 'expired' when invite_hash is not null then 'pending' else 'active' end as status
	from book_members where book_id=?`

func inviteMember(c *httpx.C) (any, error) {
	req, err := httpx.Bind[struct {
		Name string `json:"name"`
		Role string `json:"role"`
	}](c)
	if err != nil {
		return nil, err
	}
	req.Name = strings.TrimSpace(req.Name)
	if !validBookName(req.Name) || !httpx.In(req.Role, "editor viewer") {
		return nil, errs.Invalid()
	}
	code := rand.Text()
	expiry := c.Now.UTC().Add(24 * time.Hour).Format(time.RFC3339)
	id, err := db.Insert(c.Q, `insert into book_members(book_id,name,role,invite_hash,created_at,expires_at)
		values(?,?,?,?,?,?)`, c.BookID, req.Name, req.Role, credentialHash(code), c.Stamp(), expiry)
	if err != nil {
		return nil, err
	}
	c.StatusCode = 201
	return gin.H{"code": code, "member": bookMember{id, req.Name, req.Role, "pending", c.Stamp(), expiry}}, nil
}

func changeMember(c *httpx.C) (any, error) {
	req, err := httpx.Bind[struct {
		Role string `json:"role"`
	}](c)
	if err != nil {
		return nil, err
	}
	if !httpx.In(req.Role, "editor viewer") {
		return nil, errs.Invalid()
	}
	if _, err = c.Q.Exec("update book_members set role=? where book_id=? and id=?", req.Role, c.BookID, c.ID); err != nil {
		return nil, err
	}
	return db.One[bookMember](c.Q, memberSelect+" and id=?", c.Stamp(), c.BookID, c.ID)
}

func revokeMember(c *httpx.C) (any, error) {
	r, err := c.Q.Exec("delete from book_members where book_id=? and id=?", c.BookID, c.ID)
	if err != nil {
		return nil, err
	}
	n, err := r.RowsAffected()
	if err != nil {
		return nil, err
	}
	if n == 0 {
		return nil, errs.NotFound("成员不存在")
	}
	return httpx.OK()
}

func joinBook(lim *auth.Limiter) httpx.Handler {
	return func(c *httpx.C) (any, error) {
		ip := c.ClientIP()
		now := time.Now().UTC()
		if wait, blocked := lim.Check(ip, now); blocked {
			c.Header("Retry-After", strconv.Itoa(wait))
			return nil, errs.TooManyRequests("尝试次数过多，请稍后再试")
		}
		req, err := httpx.Bind[struct {
			Code string `json:"code"`
		}](c)
		if err != nil {
			return nil, err
		}
		token := "mb_" + rand.Text() + rand.Text()
		hash := credentialHash(token)
		expiry := now.Add(auth.SessionSeconds * time.Second).Format(time.RFC3339)
		r, err := c.Q.Exec(`update book_members set invite_hash=null, session_hash=?, expires_at=?
			where invite_hash=? and expires_at>?`, hash, expiry, credentialHash(strings.TrimSpace(req.Code)), now.Format(time.RFC3339))
		if err != nil {
			return nil, err
		}
		n, err := r.RowsAffected()
		if err != nil {
			return nil, err
		}
		if n != 1 {
			lim.RecordFailure(ip, now)
			return nil, errs.BadRequest("邀请码无效或已过期")
		}
		access, err := lookupMember(c.Context, c.Q, hash)
		if err != nil {
			return nil, err
		}
		c.OnCommit(func() {
			lim.Reset(ip)
			auth.Set(c.Context, token, auth.SessionSeconds)
		})
		return gin.H{"user": access.User, "token": token, "book": access.Book}, nil
	}
}

func (h *BookHub) selectStore(c *httpx.C) error {
	if _, err := h.selectBook(c); err != nil {
		return err
	}
	store, release, err := h.acquire(c.Request.Context(), c.BookID)
	if err == nil {
		c.DB = store
		if prev, ok := c.Get(bookReleaseKey); ok {
			if prevFn, ok := prev.(func()); ok && prevFn != nil {
				prevFn()
			}
		}
		c.Set(bookReleaseKey, release)
	}
	return err
}

func (h *BookHub) business(c *httpx.C) error {
	if err := h.authorize(c); err != nil {
		return err
	}
	return h.selectStore(c)
}

func (h *BookHub) identity(c *httpx.C) error {
	// Preferences are part of each business backup. All credentials, device
	// sessions and profile routes stay on the original identity store.
	if c.FullPath() == "/api/v1/auth/preferences" {
		return h.selectStore(c)
	}
	return nil
}
