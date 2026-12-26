package main

import (
	"context"
	"crypto/tls"
	"errors"
	"flag"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"sky-ledger/internal/modules/ai"
	"sky-ledger/internal/modules/notifications"
	"sky-ledger/internal/platform/auth"
	"sky-ledger/internal/platform/buildinfo"
	"sky-ledger/internal/platform/config"
	"sky-ledger/internal/platform/crypto"
	"sky-ledger/internal/platform/db"
	"sky-ledger/serverapp"

	"github.com/gin-gonic/gin"
)

type bookHub struct{ *serverapp.BookHub }

func (h *bookHub) close() { h.Close() }

func newBookHub(root *db.DB, key auth.Key, worker bool) *bookHub {
	return &bookHub{serverapp.NewBookHub(root, key, worker)}
}

func setupRouter(d *db.DB, cfg config.Config) (*gin.Engine, func()) {
	return serverapp.SetupRouter(d, cfg)
}

func router(d *db.DB, cfg config.Config) *gin.Engine {
	r, _ := setupRouter(d, cfg)
	return r
}

func main() {
	showVersion := flag.Bool("version", false, "print version and exit")
	flag.Parse()
	if *showVersion {
		fmt.Println(buildinfo.FormatVersion("sky-ledger", db.CurrentSchemaVersion))
		return
	}
	cfg := config.Load()
	cfg.JWTSecretPersistent = !cfg.JWTSecretGenerated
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
	r, stopNotify := serverapp.SetupRouter(d, cfg)
	defer stopNotify()
	schemaVersion, err := db.SchemaVersion(d.RO)
	if err != nil {
		schemaVersion = db.CurrentSchemaVersion
	}
	log.Printf("starting %s (driver=%s, port=%s)", buildinfo.FormatVersion("sky-ledger", schemaVersion), cfg.DBDriver, cfg.Port)
	srv := http.Server{Addr: ":" + cfg.Port, Handler: r, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 60 * time.Second, IdleTimeout: 90 * time.Second}
	if cfg.TLSCertFile != "" {
		srv.TLSConfig = &tls.Config{MinVersion: tls.VersionTLS12}
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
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
