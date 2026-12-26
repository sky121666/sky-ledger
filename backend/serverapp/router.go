package serverapp

import (
	"log"
	"net/http"
	"net/url"
	"os"
	"path"
	"strings"
	"time"

	"sky-ledger/internal/modules/accounts"
	"sky-ledger/internal/modules/ai"
	"sky-ledger/internal/modules/analytics"
	"sky-ledger/internal/modules/budgets"
	"sky-ledger/internal/modules/catalog"
	"sky-ledger/internal/modules/identity"
	"sky-ledger/internal/modules/inventory"
	"sky-ledger/internal/modules/ledger"
	"sky-ledger/internal/modules/liabilities"
	"sky-ledger/internal/modules/notifications"
	"sky-ledger/internal/modules/ops"
	"sky-ledger/internal/modules/sync"
	"sky-ledger/internal/modules/webhooks"
	"sky-ledger/internal/modules/widgets"
	"sky-ledger/internal/platform/auth"
	"sky-ledger/internal/platform/config"
	"sky-ledger/internal/platform/db"
	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"

	"github.com/gin-gonic/gin"
)

func cors(origins []string) gin.HandlerFunc {
	return func(c *gin.Context) {
		o := c.GetHeader("Origin")
		if o == "" {
			return
		}
		u, e := url.Parse(o)
		allowed := false
		if e == nil {
			scheme := "http"
			if auth.IsHTTPS(c) {
				scheme = "https"
			}
			allowed = o == scheme+"://"+c.Request.Host
			if !allowed && c.Request.URL != nil && c.Request.URL.Scheme != "" && c.Request.Host != "" {
				allowed = o == c.Request.URL.Scheme+"://"+c.Request.Host
			}
			for _, v := range origins {
				v = strings.TrimSpace(v)
				if v == o || strings.HasSuffix(v, ":*") && u.Port() != "" && strings.TrimSuffix(v, "*")+u.Port() == o {
					allowed = true
				}
			}
		}
		if !allowed {
			httpx.WriteError(c, errs.Forbidden("来源未授权"))
			return
		}
		c.Header("Vary", "Origin")
		c.Header("Access-Control-Allow-Origin", o)
		c.Header("Access-Control-Allow-Credentials", "true")
		c.Header("Access-Control-Allow-Headers", "Authorization, Content-Type, Idempotency-Key, If-Unmodified-Since, X-Book-ID, X-Expected-User, X-Sky-Token")
		c.Header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
		if c.Request.Method == "OPTIONS" {
			c.AbortWithStatus(204)
		}
	}
}

func securityHeaders(requireHTTPS bool) gin.HandlerFunc {
	return func(c *gin.Context) {
		c.Header("X-Content-Type-Options", "nosniff")
		c.Header("Referrer-Policy", "strict-origin-when-cross-origin")
		https := auth.IsHTTPS(c)
		if https {
			c.Header("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
		}
		if requireHTTPS && !https {
			if c.Request.URL.Path == "/api/v1/health" && auth.IsLoopbackRemote(c.Request.RemoteAddr) {
				c.Next()
				return
			}
			httpx.WriteError(c, errs.Forbidden("当前服务要求使用 HTTPS 访问"))
			return
		}
		c.Next()
	}
}

type routerHooks struct {
	localSync    *localSyncEngine
	events       *eventRing
	onLocalWrite func(bookID string)
	onLogout     func()
}

func SetupRouter(d *db.DB, cfg config.Config) (*gin.Engine, func()) {
	r, _, stop := setupRouterWithHooks(d, cfg, routerHooks{})
	return r, stop
}

func setupRouterWithLocalSync(d *db.DB, cfg config.Config, localSync *localSyncEngine) (*gin.Engine, func()) {
	r, _, stop := setupRouterWithHooks(d, cfg, routerHooks{localSync: localSync})
	return r, stop
}

func setupRouterWithHooks(d *db.DB, cfg config.Config, hooks routerHooks) (*gin.Engine, *BookHub, func()) {
	if gin.Mode() != cfg.Mode {
		gin.SetMode(cfg.Mode)
	}
	auth.SetTrustedProxies(cfg.TrustedProxies)
	r := gin.New()
	if err := r.SetTrustedProxies(cfg.TrustedProxies); err != nil {
		log.Printf("WARNING: invalid LEDGER_TRUSTED_PROXIES: %v", err)
	}
	r.Use(httpx.Recovery(), securityHeaders(cfg.RequireHTTPS), cors(cfg.Origins))
	if !cfg.DisableCompression {
		r.Use(httpx.Compress())
	}
	if hooks.localSync != nil || hooks.onLocalWrite != nil || hooks.onLogout != nil {
		r.Use(localWriteHookMiddleware(hooks.localSync, hooks.onLocalWrite, hooks.onLogout))
	}
	key := auth.Key(cfg.Secret)
	books := NewBookHub(d, key, cfg.Mode != "test")
	if hooks.localSync != nil {
		hooks.localSync.storeForBook = books.acquire
	}
	loginLim := auth.NewLimiter(5, 5*time.Minute)
	webhookLim := auth.NewLimiter(5, 5*time.Minute)
	webhookSuccessLim := auth.NewLimiter(60, time.Minute)
	a := httpx.API{RouterGroup: r.Group("/api/v1", books.releaseMiddleware, books.guard), DB: d, Scope: books.identity}
	updateEnabled := !cfg.UpdateCheckDisabled
	identity.Register(a, key, loginLim, identity.Options{
		JWTSecretPersistent: cfg.JWTSecretPersistent || !cfg.JWTSecretGenerated,
		UpdateCheckEnabled:  &updateEnabled,
		ReleaseAPIURL:       cfg.ReleaseAPIURL,
	})
	books.register(a)
	registerLocalSyncRoutes(r, books, hooks.localSync)
	registerLocalEventRoutes(r, books, hooks.events)
	a.Scope = books.selectStore
	webhooks.RegisterPublic(a, webhookLim, webhookSuccessLim)
	a.Scope = books.business
	for _, register := range []func(httpx.API){
		accounts.Register, ledger.Register, catalog.Register, inventory.Register, registerShopping,
		ai.Register, liabilities.Register, analytics.Register, budgets.Register, notifications.Register,
		webhooks.Register, ops.Register, widgets.Register, sync.Register,
	} {
		register(a)
	}
	r.NoRoute(func(c *gin.Context) {
		p := c.Request.URL.Path
		if strings.HasPrefix(p, "/api/") || (c.Request.Method != http.MethodGet && c.Request.Method != http.MethodHead) {
			httpx.WriteError(c, errs.NotFound("接口不存在"))
			return
		}
		root, e := os.OpenRoot(cfg.Web)
		if e != nil {
			httpx.WriteError(c, errs.NotFound("静态资源不存在"))
			return
		}
		defer root.Close()
		name := strings.TrimPrefix(path.Clean("/"+p), "/")
		info, e := root.Stat(name)
		if e != nil || info.IsDir() {
			name = "index.html"
			info, e = root.Stat(name)
			if e != nil {
				httpx.WriteError(c, errs.NotFound("资源不存在"))
				return
			}
		}
		f, e := root.Open(name)
		if e != nil {
			httpx.WriteError(c, errs.NotFound("资源不存在"))
			return
		}
		defer f.Close()
		switch {
		case strings.HasPrefix(name, "assets/"):
			c.Header("Cache-Control", "public, max-age=31536000, immutable")
		case name == "index.html" || name == "manifest.webmanifest":
			c.Header("Cache-Control", "no-cache")
		default:
			c.Header("Cache-Control", "public, max-age=86400")
		}
		http.ServeContent(c.Writer, c.Request, name, info.ModTime(), f)
	})
	return r, books, books.Close
}

func localWriteHookMiddleware(engine *localSyncEngine, onWrite func(bookID string), onLogout func()) gin.HandlerFunc {
	return func(c *gin.Context) {
		c.Next()
		status := c.Writer.Status()
		if status < 200 || status >= 300 {
			return
		}
		m := c.Request.Method
		p := c.Request.URL.Path
		if m == http.MethodPost && p == "/api/v1/auth/logout" {
			if onLogout != nil {
				onLogout()
			}
			return
		}
		if m != http.MethodPost && m != http.MethodPut && m != http.MethodPatch && m != http.MethodDelete {
			return
		}
		if !strings.HasPrefix(p, "/api/v1/") || strings.HasPrefix(p, "/api/v1/local-sync/") || strings.HasPrefix(p, "/api/v1/auth/") {
			return
		}
		if engine != nil {
			engine.NotifyLocalWrite()
		}
		if onWrite != nil {
			bookID := strings.TrimSpace(c.GetHeader("X-Book-ID"))
			if bookID == "" {
				bookID = "main"
			}
			onWrite(bookID)
		}
	}
}
