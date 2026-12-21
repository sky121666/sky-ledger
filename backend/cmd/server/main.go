package main

import (
	"context"
	"crypto/tls"
	"errors"
	"log"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"path"
	"strings"
	"syscall"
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
	"sky-ledger/internal/modules/webhooks"
	"sky-ledger/internal/modules/widgets"
	"sky-ledger/internal/platform/auth"
	"sky-ledger/internal/platform/config"
	"sky-ledger/internal/platform/crypto"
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
		c.Header("Access-Control-Allow-Headers", "Authorization, Content-Type, Idempotency-Key, If-Unmodified-Since")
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

func setupRouter(d *db.DB, cfg config.Config) (*gin.Engine, func()) {
	gin.SetMode(cfg.Mode)
	auth.SetTrustedProxies(cfg.TrustedProxies)
	r := gin.New()
	if err := r.SetTrustedProxies(cfg.TrustedProxies); err != nil {
		log.Printf("WARNING: invalid LEDGER_TRUSTED_PROXIES: %v", err)
	}
	r.Use(securityHeaders(cfg.RequireHTTPS), cors(cfg.Origins), httpx.Compress())
	engine := notifications.NewEngine(d, cfg.Mode != "test")
	loginLim := auth.NewLimiter(5, 5*time.Minute)
	webhookLim := auth.NewLimiter(5, 5*time.Minute)
	webhookSuccessLim := auth.NewLimiter(60, time.Minute)
	a := httpx.API{RouterGroup: r.Group("/api/v1"), DB: d}
	key := auth.Key(cfg.Secret)
	identity.Register(a, key, loginLim)
	webhooks.RegisterPublic(a, webhookLim, webhookSuccessLim)
	a.Check = key.Valid
	for _, register := range []func(httpx.API){accounts.Register, ledger.Register, catalog.Register, inventory.Register, ai.Register, liabilities.Register, analytics.Register, budgets.Register, notifications.Register, webhooks.Register, ops.Register, widgets.Register} {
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
	return r, engine.Close
}

func router(d *db.DB, cfg config.Config) *gin.Engine {
	r, _ := setupRouter(d, cfg)
	return r
}

func main() {
	cfg := config.Load()
	if err := cfg.Validate(); err != nil {
		log.Fatal("invalid configuration: ", err)
	}
	vault, err := crypto.NewVault(cfg.EncryptionKey)
	if err != nil {
		log.Fatal(err)
	}
	d, e := db.OpenWithOptions(db.Options{Driver: cfg.DBDriver, DSN: cfg.DBDSN, Path: cfg.Path})
	if e != nil {
		log.Fatal(e)
	}
	defer d.Close()
	d.SetVault(vault)
	if vault.Enabled() {
		encCtx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		if err = ai.EncryptPlaintextSecrets(encCtx, d); err != nil {
			cancel()
			log.Fatal("encrypt AI provider secrets: ", err)
		}
		if err = notifications.EncryptPlaintextSecrets(encCtx, d); err != nil {
			cancel()
			log.Fatal("encrypt notification channel secrets: ", err)
		}
		cancel()
	}
	if cfg.Mode == "release" {
		if cfg.JWTSecretGenerated {
			log.Printf("WARNING: LEDGER_JWT_SECRET is not set; sessions will reset on restart")
		}
		if !vault.Enabled() {
			log.Printf("WARNING: LEDGER_ENCRYPTION_KEY is not set; AI and notification secrets are stored in plaintext")
		}
	}
	if cfg.RequireProductionSecurity && !cfg.RequireHTTPS && cfg.TLSCertFile == "" {
		log.Printf("WARNING: LEDGER_REQUIRE_PRODUCTION_SECURITY=true without HTTPS enforcement; set LEDGER_REQUIRE_HTTPS=true or configure TLS for public deployments")
	}
	r, stopNotify := setupRouter(d, cfg)
	defer stopNotify()
	srv := http.Server{Addr: ":" + cfg.Port, Handler: r, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 60 * time.Second, IdleTimeout: 90 * time.Second}
	if cfg.TLSCertFile != "" {
		srv.TLSConfig = &tls.Config{MinVersion: tls.VersionTLS12}
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	go notifications.StartScheduler(ctx, d, func(c context.Context, dbx *db.DB, now time.Time) {
		_, _ = ledger.RunDueRecurring(c, dbx, now)
	})
	go func() {
		var e error
		if cfg.TLSCertFile != "" {
			e = srv.ListenAndServeTLS(cfg.TLSCertFile, cfg.TLSKeyFile)
		} else {
			e = srv.ListenAndServe()
		}
		if !errors.Is(e, http.ErrServerClosed) {
			log.Fatal(e)
		}
	}()
	<-ctx.Done()
	end, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	if e := srv.Shutdown(end); e != nil {
		log.Print(e)
	}
}
