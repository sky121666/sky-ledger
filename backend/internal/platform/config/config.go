package config

import (
	"crypto/rand"
	"net"
	"net/url"
	"os"
	"strings"
)

type Config struct {
	Port, Path, Web, Mode, Secret string
	JWTSecretGenerated            bool
	DBDriver, DBDSN               string
	PGHost, PGPort, PGUser        string
	PGPassword, PGDatabase        string
	PGSSLMode                     string
	EncryptionKey                 string
	TrustedProxies                []string
	TLSCertFile, TLSKeyFile       string
	Origins                       []string
}

func env(k, d string) string {
	if v := os.Getenv("LEDGER_" + k); v != "" {
		return v
	}
	return d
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
		Port:               env("PORT", "8080"),
		Path:               env("DB_PATH", "ledger.db"),
		DBDriver:           driver,
		DBDSN:              dsn,
		PGHost:             pgHost,
		PGPort:             pgPort,
		PGUser:             pgUser,
		PGPassword:         pgPassword,
		PGDatabase:         pgDB,
		PGSSLMode:          pgSSL,
		EncryptionKey:      strings.TrimSpace(os.Getenv("LEDGER_ENCRYPTION_KEY")),
		TrustedProxies:     splitCSV(env("TRUSTED_PROXIES", "127.0.0.1/32,::1/128")),
		Web:                env("WEB_DIST", "web"),
		Mode:               env("MODE", "release"),
		Secret:             secret,
		JWTSecretGenerated: generated,
		TLSCertFile:        env("TLS_CERT_FILE", ""),
		TLSKeyFile:         env("TLS_KEY_FILE", ""),
		Origins:            splitCSV(env("CORS_ORIGINS", "tauri://localhost,http://tauri.localhost,capacitor://localhost,http://localhost:*,http://127.0.0.1:*")),
	}
}
