package identity

import (
	"errors"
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

type device struct {
	ID           int64   `json:"id"`
	DeviceName   string  `json:"device_name"`
	Platform     string  `json:"platform"`
	IsCurrent    bool    `json:"is_current"`
	CreatedAt    string  `json:"created_at"`
	LastActiveAt string  `json:"last_active_at"`
	LastSyncAt   *string `json:"last_sync_at"`
	ExpiresAt    string  `json:"expires_at"`
}

func deviceInfo(b credentials, agent string) (string, string, error) {
	name, platform := strings.TrimSpace(b.DeviceName), strings.TrimSpace(b.Platform)
	invalid := func(s string, max int) bool {
		return utf8.RuneCountInString(s) > max || strings.IndexFunc(s, func(r rune) bool {
			return unicode.IsControl(r) || unicode.Is(unicode.Bidi_Control, r)
		}) >= 0
	}
	if invalid(name, 64) || invalid(platform, 32) {
		return "", "", errs.Invalid()
	}
	// Store only the recognized product names, never the raw User-Agent.
	ua := strings.ToLower(agent)
	identify := func(fallback string, rules ...[2]string) string {
		for _, rule := range rules {
			if strings.Contains(ua, rule[0]) {
				return rule[1]
			}
		}
		return fallback
	}
	if platform == "" {
		platform = identify("未知平台", [2]string{"ipad", "iPadOS"}, [2]string{"iphone", "iOS"},
			[2]string{"android", "Android"}, [2]string{"windows", "Windows"},
			[2]string{"macintosh", "macOS"}, [2]string{"linux", "Linux"})
	}
	if name == "" {
		name = identify("未知设备", [2]string{"mygo", "sky账本桌面版"}, [2]string{"tauri", "sky账本桌面版"}, [2]string{"; wv)", "Android WebView"},
			[2]string{"edg", "Edge"}, [2]string{"opr/", "Opera"}, [2]string{"fxios", "Firefox"}, [2]string{"firefox", "Firefox"},
			[2]string{"chrome/", "Chrome"}, [2]string{"crios", "Chrome"}, [2]string{"safari/", "Safari"},
			[2]string{"iphone", "iPhone"}, [2]string{"ipad", "iPad"}, [2]string{"curl/", "curl"})
	}
	return name, platform, nil
}

// Serialize session creation, revocation and password rotation on the owner.
// SQLite already holds the sole writer through BEGIN IMMEDIATE.
func lockOwner(q db.Query) (int64, error) {
	stmt := "select epoch from users where id=1"
	if db.IsPostgres(q) {
		stmt += " for update"
	}
	var epoch int64
	err := q.QueryRow(stmt).Scan(&epoch)
	return epoch, err
}

func activeOwner(c *httpx.C) error {
	if auth.SessionID(c.Context) == 0 {
		return errs.Unauthorized("请先登录")
	}
	if _, err := lockOwner(c.Q); err != nil {
		return err
	}
	return auth.Recheck(c.Context, c.Q)
}

func listDevices(c *httpx.C) (any, error) {
	id := auth.SessionID(c.Context)
	if id == 0 {
		return nil, errs.Unauthorized("请先登录")
	}
	rows, err := db.Select[device](c.Q, `select id,device_name,platform,id=? as is_current,
		created_at,last_active_at,last_sync_at,expires_at from auth_sessions
		where user_id=1 and epoch=(select epoch from users where id=1) and expires_at>?
		order by is_current desc,last_active_at desc,id desc`, id, time.Now().UTC().Format(time.RFC3339))
	if err != nil {
		return nil, err
	}
	if len(rows) == 0 || !rows[0].IsCurrent {
		return nil, errs.Unauthorized("请先登录")
	}
	c.Header("Cache-Control", "no-store")
	return httpx.Items(rows, nil)
}

func revokeDevice(c *httpx.C) (any, error) {
	if err := activeOwner(c); err != nil {
		return nil, err
	}
	if c.ID == auth.SessionID(c.Context) {
		return nil, errs.BadRequest("请通过账号设置退出当前设备")
	}
	result, err := c.Q.Exec(`delete from auth_sessions where user_id=1 and id=?
		and epoch=(select epoch from users where id=1) and expires_at>?`, c.ID, time.Now().UTC().Format(time.RFC3339))
	if err != nil {
		return nil, err
	}
	n, err := result.RowsAffected()
	if err != nil {
		return nil, err
	}
	if n == 0 {
		return nil, errs.NotFound("该设备已退出或不存在")
	}
	return httpx.OK()
}

func revokeOthers(c *httpx.C) (any, error) {
	if err := activeOwner(c); err != nil {
		return nil, err
	}
	result, err := c.Q.Exec(`delete from auth_sessions where user_id=1 and id<>?
		and epoch=(select epoch from users where id=1) and expires_at>?`, auth.SessionID(c.Context), time.Now().UTC().Format(time.RFC3339))
	if err != nil {
		return nil, err
	}
	n, err := result.RowsAffected()
	return gin.H{"ok": true, "revoked": n}, err
}

func logout(c *httpx.C, k auth.Key) (any, error) {
	if err := k.Valid(c.Context, c.Q); err == nil {
		if _, err = lockOwner(c.Q); err != nil {
			return nil, err
		}
		if _, err = c.Q.Exec("delete from auth_sessions where id=?", auth.SessionID(c.Context)); err != nil {
			return nil, err
		}
	} else {
		var app *errs.AppError
		if !errors.As(err, &app) || app.Status != 401 {
			return nil, err
		}
	}
	c.OnCommit(func() { auth.Set(c.Context, "", -1) })
	return httpx.OK()
}
