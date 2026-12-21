package config

import (
	"crypto/rand"
	"os"
	"strings"
)

type Config struct {
	Port, Path, Web, Mode, Secret string
	DBDriver, DBDSN               string
	TLSCertFile, TLSKeyFile       string
	Origins                       []string
}

func env(k, d string) string {
	if v := os.Getenv("LEDGER_" + k); v != "" {
		return v
	}
	return d
}
func Load() Config {
	return Config{
		Port:        env("PORT", "8080"),
		Path:        env("DB_PATH", "ledger.db"),
		DBDriver:    env("DB_DRIVER", "sqlite"),
		DBDSN:       env("DB_DSN", ""),
		Web:         env("WEB_DIST", "web"),
		Mode:        env("MODE", "release"),
		Secret:      env("JWT_SECRET", rand.Text()+rand.Text()),
		TLSCertFile: env("TLS_CERT_FILE", ""),
		TLSKeyFile:  env("TLS_KEY_FILE", ""),
		Origins:     strings.Split(env("CORS_ORIGINS", "tauri://localhost,http://tauri.localhost,capacitor://localhost,http://localhost:*,http://127.0.0.1:*"), ","),
	}
}
