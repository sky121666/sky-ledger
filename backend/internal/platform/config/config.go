package config

import (
	"crypto/rand"
	"errors"
	"net"
	"net/url"
	"os"
	"strings"
)

type Config struct {
	Port, Path, Web, Mode, Secret string
	JWTSecretGenerated            bool
	JWTSecretPersistent           bool
	DBDriver, DBDSN               string
	PGHost, PGPort, PGUser        string
	PGPassword, PGDatabase        string
	PGSSLMode                     string
	EncryptionKey                 string
	TrustedProxies                []string
	TLSCertFile, TLSKeyFile       string
	RequireProductionSecurity     bool
	RequireHTTPS                  bool
	DisableCompression            bool
	UpdateCheckDisabled           bool
	ReleaseAPIURL                 string
	Origins                       []string
}

func env(k, d string) string {
	if v := os.Getenv("LEDGER_" + k); v != "" {
		return v
	}
	return d
}

func envBool(k string, d bool) bool {
	v := strings.ToLower(strings.TrimSpace(os.Getenv("LEDGER_" + k)))
	switch v {
	case "1", "true", "yes", "on":
		return true
	case "0", "false", "no", "off":
		return false
	default:
		return d
	}
}

// BuildPostgresDSN builds a URL-encoded PostgreSQL DSN from discrete parameters when DBDSN is empty.
func BuildPostgresDSN(host, port, user, password, database, sslmode string) string {
	if strings.TrimSpace(host) == "" {
		return ""
	}
	if port == "" {
		port = "5432"
	}
	if database == "" {
		database = "ledger"
	}
	if sslmode == "" {
		sslmode = "disable"
	}
	u := &url.URL{
		Scheme:   "postgres",
		Host:     net.JoinHostPort(host, port),
		Path:     "/" + database,
		RawQuery: "sslmode=" + url.QueryEscape(sslmode),
	}
	if user != "" {
		u.User = url.UserPassword(user, password)
	}
	return u.String()
}

func splitCSV(raw string) []string {
	parts := strings.Split(raw, ",")
	out := make([]string, 0, len(parts))
	for _, p := range parts {
		if s := strings.TrimSpace(p); s != "" {
			out = append(out, s)
		}
	}
	return out
}

func Load() Config {
	secret := os.Getenv("LEDGER_JWT_SECRET")
	generated := false
	if secret == "" {
		secret = rand.Text() + rand.Text()
		generated = true
	}
	driver := env("DB_DRIVER", "sqlite")
	dsn := env("DB_DSN", "")
	pgHost := env("POSTGRES_HOST", "")
	pgPort := env("POSTGRES_PORT", "5432")
	pgUser := env("POSTGRES_USER", "ledger")
	pgPassword := os.Getenv("LEDGER_POSTGRES_PASSWORD")
	pgDB := env("POSTGRES_DB", "ledger")
	pgSSL := env("POSTGRES_SSLMODE", "disable")
	if driver == "postgres" && dsn == "" && pgHost != "" {
		dsn = BuildPostgresDSN(pgHost, pgPort, pgUser, pgPassword, pgDB, pgSSL)
	}
	return Config{
		Port:                      env("PORT", "8080"),
		Path:                      env("DB_PATH", "ledger.db"),
		DBDriver:                  driver,
		DBDSN:                     dsn,
		PGHost:                    pgHost,
		PGPort:                    pgPort,
		PGUser:                    pgUser,
		PGPassword:                pgPassword,
		PGDatabase:                pgDB,
		PGSSLMode:                 pgSSL,
		EncryptionKey:             strings.TrimSpace(os.Getenv("LEDGER_ENCRYPTION_KEY")),
		TrustedProxies:            splitCSV(env("TRUSTED_PROXIES", "127.0.0.1/32,::1/128")),
		Web:                       env("WEB_DIST", "web"),
		Mode:                      env("MODE", "release"),
		Secret:                    secret,
		JWTSecretGenerated:        generated,
		JWTSecretPersistent:       !generated,
		TLSCertFile:               env("TLS_CERT_FILE", ""),
		TLSKeyFile:                env("TLS_KEY_FILE", ""),
		RequireProductionSecurity: envBool("REQUIRE_PRODUCTION_SECURITY", false),
		RequireHTTPS:              envBool("REQUIRE_HTTPS", false),
		UpdateCheckDisabled:       !envBool("UPDATE_CHECK_ENABLED", true),
		ReleaseAPIURL:             strings.TrimSpace(env("RELEASE_API_URL", "")),
		Origins:                   splitCSV(env("CORS_ORIGINS", "mygo://localhost,http://mygo.localhost,https://mygo.localhost,tauri://localhost,http://tauri.localhost,https://tauri.localhost,capacitor://localhost,https://localhost,http://localhost,http://localhost:*,http://127.0.0.1:*")),
	}
}

func isWeakPlaceholder(s string, weak ...string) bool {
	low := strings.ToLower(strings.TrimSpace(s))
	for _, w := range weak {
		if low == w {
			return true
		}
	}
	return false
}

// Validate enforces TLS pairing and optional fail-closed production security invariants.
func (c Config) Validate() error {
	if (c.TLSCertFile == "") != (c.TLSKeyFile == "") {
		return errors.New("LEDGER_TLS_CERT_FILE and LEDGER_TLS_KEY_FILE must be configured together")
	}
	if !c.RequireProductionSecurity {
		return nil
	}
	jwtSecret := strings.TrimSpace(c.Secret)
	if c.JWTSecretGenerated || len(jwtSecret) < 32 || isWeakPlaceholder(jwtSecret, "change-me", "changeme", "secret") {
		return errors.New("LEDGER_JWT_SECRET must be explicitly set to a strong value (>= 32 chars) when LEDGER_REQUIRE_PRODUCTION_SECURITY=true")
	}
	if strings.TrimSpace(c.EncryptionKey) == "" {
		return errors.New("LEDGER_ENCRYPTION_KEY is required when LEDGER_REQUIRE_PRODUCTION_SECURITY=true")
	}
	if c.DBDriver == "postgres" {
		pw := c.PGPassword
		if strings.TrimSpace(c.DBDSN) != "" {
			u, err := url.Parse(c.DBDSN)
			if err != nil {
				return errors.New("LEDGER_DB_DSN is invalid")
			}
			pw, _ = u.User.Password()
		}
		if strings.TrimSpace(pw) == "" || isWeakPlaceholder(pw, "change-me", "changeme", "postgres", "password") {
			return errors.New("PostgreSQL password must be set to a non-placeholder value when LEDGER_REQUIRE_PRODUCTION_SECURITY=true")
		}
	}
	return nil
}
