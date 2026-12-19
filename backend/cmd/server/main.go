package main

import (
	"context"
	"database/sql"
	"errors"
	"github.com/gin-gonic/gin"
	"log"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"path"
	"personal-ledger/internal/modules/accounts"
	"personal-ledger/internal/modules/ai"
	"personal-ledger/internal/modules/analytics"
	"personal-ledger/internal/modules/budgets"
	"personal-ledger/internal/modules/catalog"
	"personal-ledger/internal/modules/identity"
	"personal-ledger/internal/modules/inventory"
	"personal-ledger/internal/modules/ledger"
	"personal-ledger/internal/modules/liabilities"
	"personal-ledger/internal/modules/ops"
	"personal-ledger/internal/modules/widgets"
	"personal-ledger/internal/platform/auth"
	"personal-ledger/internal/platform/config"
	"personal-ledger/internal/platform/db"
	"personal-ledger/internal/platform/httpx"
	"strings"
	"syscall"
	"time"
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
			if c.Request.TLS != nil {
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
			httpx.Error(c, 403, "来源未授权")
			return
		}
		c.Header("Vary", "Origin")
		c.Header("Access-Control-Allow-Origin", o)
		c.Header("Access-Control-Allow-Credentials", "true")
		c.Header("Access-Control-Allow-Headers", "Authorization, Content-Type, Idempotency-Key")
		c.Header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
		if c.Request.Method == "OPTIONS" {
			c.AbortWithStatus(204)
		}
	}
}
func router(d *sql.DB, cfg config.Config) *gin.Engine {
	gin.SetMode(cfg.Mode)
	r := gin.New()
	r.Use(cors(cfg.Origins))
	a := httpx.API{RouterGroup: r.Group("/api/v1"), DB: d}
	key := auth.Key(cfg.Secret)
	identity.Register(a, key)
	a.Check = key.Valid
	for _, register := range []func(httpx.API){accounts.Register, ledger.Register, catalog.Register, inventory.Register, ai.Register, liabilities.Register, analytics.Register, budgets.Register, ops.Register, widgets.Register} {
		register(a)
	}
	r.NoRoute(func(c *gin.Context) {
		p := c.Request.URL.Path
		if strings.HasPrefix(p, "/api/") || c.Request.Method != "GET" {
			httpx.Error(c, 404, "接口不存在")
			return
		}
		root, e := os.OpenRoot(cfg.Web)
		if e != nil {
			httpx.Error(c, 404, "静态资源不存在")
			return
		}
		defer root.Close()
		name := strings.TrimPrefix(path.Clean("/"+p), "/")
		if info, e := root.Stat(name); e != nil || info.IsDir() {
			name = "index.html"
		}
		f, e := root.Open(name)
		if e != nil {
			httpx.Error(c, 404, "资源不存在")
			return
		}
		defer f.Close()
		c.Status(200)
		http.ServeContent(c.Writer, c.Request, name, time.Time{}, f)
	})
	return r
}
func main() {
	cfg := config.Load()
	d, e := db.Open(cfg.Path)
	if e != nil {
		log.Fatal(e)
	}
	defer d.Close()
	srv := http.Server{Addr: ":" + cfg.Port, Handler: router(d, cfg), ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 60 * time.Second, IdleTimeout: 90 * time.Second}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	go func() {
		if e := srv.ListenAndServe(); !errors.Is(e, http.ErrServerClosed) {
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
