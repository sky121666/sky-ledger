package config

import (
	"crypto/rand"
	"os"
	"strings"
)

type Config struct {
	Port, Path, Web, Mode, Secret string
	Origins                       []string
}

func env(k, d string) string {
	if v := os.Getenv("LEDGER_" + k); v != "" {
		return v
	}
	return d
}
func Load() Config {
	return Config{env("PORT", "8080"), env("DB_PATH", "ledger.db"), env("WEB_DIST", "web"), env("MODE", "release"), env("JWT_SECRET", rand.Text()+rand.Text()), strings.Split(env("CORS_ORIGINS", "tauri://localhost,http://tauri.localhost,capacitor://localhost,http://localhost:*,http://127.0.0.1:*"), ",")}
}
