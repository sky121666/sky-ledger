package config

import (
	"slices"
	"strings"
	"testing"
)

func clearLedgerEnv(t *testing.T) {
	t.Helper()
	keys := []string{
		"LEDGER_PORT",
		"LEDGER_DB_PATH",
		"LEDGER_DB_DRIVER",
		"LEDGER_DB_DSN",
		"LEDGER_POSTGRES_HOST",
		"LEDGER_POSTGRES_PORT",
		"LEDGER_POSTGRES_USER",
		"LEDGER_POSTGRES_PASSWORD",
		"LEDGER_POSTGRES_DB",
		"LEDGER_POSTGRES_SSLMODE",
		"LEDGER_ENCRYPTION_KEY",
		"LEDGER_TRUSTED_PROXIES",
		"LEDGER_WEB_DIST",
		"LEDGER_MODE",
		"LEDGER_JWT_SECRET",
		"LEDGER_TLS_CERT_FILE",
		"LEDGER_TLS_KEY_FILE",
		"LEDGER_REQUIRE_PRODUCTION_SECURITY",
		"LEDGER_REQUIRE_HTTPS",
		"LEDGER_CORS_ORIGINS",
	}
	for _, k := range keys {
		t.Setenv(k, "")
	}
}

func TestLoadDefaults(t *testing.T) {
	clearLedgerEnv(t)

	cfg := Load()
	if cfg.Port != "8080" {
		t.Fatalf("Port = %q, want 8080", cfg.Port)
	}
	if cfg.Path != "ledger.db" {
		t.Fatalf("Path = %q, want ledger.db", cfg.Path)
	}
	if cfg.Web != "web" {
		t.Fatalf("Web = %q, want web", cfg.Web)
	}
	if cfg.Mode != "release" {
		t.Fatalf("Mode = %q, want release", cfg.Mode)
	}
	if cfg.DBDriver != "sqlite" {
		t.Fatalf("DBDriver = %q, want sqlite", cfg.DBDriver)
	}
	if cfg.DBDSN != "" {
		t.Fatalf("DBDSN = %q, want empty", cfg.DBDSN)
	}
	if cfg.PGHost != "" || cfg.PGPort != "5432" || cfg.PGUser != "ledger" || cfg.PGPassword != "" || cfg.PGDatabase != "ledger" || cfg.PGSSLMode != "disable" {
		t.Fatalf("unexpected postgres defaults: %+v", cfg)
	}
	if !cfg.JWTSecretGenerated || len(cfg.Secret) < 32 {
		t.Fatalf("expected generated JWT secret >= 32 chars, got generated=%v len=%d", cfg.JWTSecretGenerated, len(cfg.Secret))
	}
	if cfg.EncryptionKey != "" || cfg.TLSCertFile != "" || cfg.TLSKeyFile != "" {
		t.Fatalf("expected empty optional security fields, got %+v", cfg)
	}
	if cfg.RequireProductionSecurity || cfg.RequireHTTPS {
		t.Fatalf("expected RequireProductionSecurity and RequireHTTPS to default false")
	}
	wantProxies := []string{"127.0.0.1/32", "::1/128"}
	if !slices.Equal(cfg.TrustedProxies, wantProxies) {
		t.Fatalf("TrustedProxies = %v, want %v", cfg.TrustedProxies, wantProxies)
	}
	wantOrigins := []string{
		"mygo://localhost",
		"http://mygo.localhost",
		"https://mygo.localhost",
		"tauri://localhost",
		"http://tauri.localhost",
		"https://tauri.localhost",
		"capacitor://localhost",
		"https://localhost",
		"http://localhost",
		"http://localhost:*",
		"http://127.0.0.1:*",
	}
	if !slices.Equal(cfg.Origins, wantOrigins) {
		t.Fatalf("Origins = %v, want %v", cfg.Origins, wantOrigins)
	}
}

func TestLoadCustomEnvAndBoolParsing(t *testing.T) {
	clearLedgerEnv(t)
	t.Setenv("LEDGER_PORT", "9090")
	t.Setenv("LEDGER_DB_PATH", "/tmp/custom.db")
	t.Setenv("LEDGER_WEB_DIST", "/srv/web")
	t.Setenv("LEDGER_MODE", "debug")
	t.Setenv("LEDGER_JWT_SECRET", "0123456789abcdef0123456789abcdef")
	t.Setenv("LEDGER_ENCRYPTION_KEY", "  abcdef0123456789  ")
	t.Setenv("LEDGER_TRUSTED_PROXIES", " 10.0.0.0/8 , , 192.168.1.1/32 ")
	t.Setenv("LEDGER_CORS_ORIGINS", " https://app.example.com , , http://localhost:5173 ")
	t.Setenv("LEDGER_TLS_CERT_FILE", "/etc/tls/cert.pem")
	t.Setenv("LEDGER_TLS_KEY_FILE", "/etc/tls/key.pem")
	t.Setenv("LEDGER_REQUIRE_PRODUCTION_SECURITY", " YES ")
	t.Setenv("LEDGER_REQUIRE_HTTPS", "On")

	cfg := Load()
	if cfg.Port != "9090" || cfg.Path != "/tmp/custom.db" || cfg.Web != "/srv/web" || cfg.Mode != "debug" {
		t.Fatalf("unexpected basic overrides: %+v", cfg)
	}
	if cfg.JWTSecretGenerated || cfg.Secret != "0123456789abcdef0123456789abcdef" {
		t.Fatalf("unexpected JWT secret state: generated=%v secret=%q", cfg.JWTSecretGenerated, cfg.Secret)
	}
	if cfg.EncryptionKey != "abcdef0123456789" {
		t.Fatalf("EncryptionKey = %q, want trimmed value", cfg.EncryptionKey)
	}
	if !slices.Equal(cfg.TrustedProxies, []string{"10.0.0.0/8", "192.168.1.1/32"}) {
		t.Fatalf("TrustedProxies = %v", cfg.TrustedProxies)
	}
	if !slices.Equal(cfg.Origins, []string{"https://app.example.com", "http://localhost:5173"}) {
		t.Fatalf("Origins = %v", cfg.Origins)
	}
	if cfg.TLSCertFile != "/etc/tls/cert.pem" || cfg.TLSKeyFile != "/etc/tls/key.pem" {
		t.Fatalf("unexpected TLS paths: cert=%q key=%q", cfg.TLSCertFile, cfg.TLSKeyFile)
	}
	if !cfg.RequireProductionSecurity || !cfg.RequireHTTPS {
		t.Fatalf("expected truthy envBool flags to parse true")
	}

	boolCases := []struct {
		raw  string
		def  bool
		want bool
	}{
		{"1", false, true},
		{"true", false, true},
		{"TRUE", false, true},
		{"yes", false, true},
		{"on", false, true},
		{"0", true, false},
		{"false", true, false},
		{"no", true, false},
		{"OFF", true, false},
		{"invalid", true, true},
		{"invalid", false, false},
		{"", true, true},
	}
	for _, tc := range boolCases {
		t.Setenv("LEDGER_TEST_BOOL", tc.raw)
		if got := envBool("TEST_BOOL", tc.def); got != tc.want {
			t.Fatalf("envBool(%q, %v) = %v, want %v", tc.raw, tc.def, got, tc.want)
		}
	}
}

func TestBuildPostgresDSNAndDriverLoad(t *testing.T) {
	if got := BuildPostgresDSN("   ", "5432", "u", "p", "db", "disable"); got != "" {
		t.Fatalf("blank host should return empty DSN, got %q", got)
	}
	got := BuildPostgresDSN("db.internal", "", "led@ger", "p@ss:/?#", "", "")
	want := "postgres://led%40ger:p%40ss%3A%2F%3F%23@db.internal:5432/ledger?sslmode=disable"
	if got != want {
		t.Fatalf("BuildPostgresDSN = %q, want %q", got, want)
	}
	ipv6 := BuildPostgresDSN("::1", "5440", "", "", "acct", "require")
	if ipv6 != "postgres://[::1]:5440/acct?sslmode=require" {
		t.Fatalf("IPv6 DSN = %q", ipv6)
	}

	// Postgres driver synthesizes DSN from discrete params when DB_DSN is empty.
	clearLedgerEnv(t)
	t.Setenv("LEDGER_DB_DRIVER", "postgres")
	t.Setenv("LEDGER_POSTGRES_HOST", "postgres")
	t.Setenv("LEDGER_POSTGRES_PORT", "5433")
	t.Setenv("LEDGER_POSTGRES_USER", "app")
	t.Setenv("LEDGER_POSTGRES_PASSWORD", "s3cr3t+key")
	t.Setenv("LEDGER_POSTGRES_DB", "sky")
	t.Setenv("LEDGER_POSTGRES_SSLMODE", "verify-full")
	cfg := Load()
	if cfg.DBDriver != "postgres" {
		t.Fatalf("DBDriver = %q, want postgres", cfg.DBDriver)
	}
	if cfg.DBDSN != "postgres://app:s3cr3t+key@postgres:5433/sky?sslmode=verify-full" {
		t.Fatalf("synthesized DBDSN = %q", cfg.DBDSN)
	}

	// Explicit DB_DSN takes precedence over discrete params.
	t.Setenv("LEDGER_DB_DSN", "postgres://explicit:pw@ext:5432/custom?sslmode=require")
	cfg = Load()
	if cfg.DBDSN != "postgres://explicit:pw@ext:5432/custom?sslmode=require" {
		t.Fatalf("explicit DBDSN was overwritten: %q", cfg.DBDSN)
	}

	// SQLite driver does not synthesize Postgres DSN even when POSTGRES_HOST is set.
	clearLedgerEnv(t)
	t.Setenv("LEDGER_DB_DRIVER", "sqlite")
	t.Setenv("LEDGER_POSTGRES_HOST", "postgres")
	cfg = Load()
	if cfg.DBDSN != "" {
		t.Fatalf("sqlite should keep DBDSN empty, got %q", cfg.DBDSN)
	}
}

func TestConfigValidate(t *testing.T) {
	strongJWT := strings.Repeat("a", 32)
	strongEnc := strings.Repeat("b", 64)
	strongPG := "sTr0ng-pg-pass-987654321"

	cases := []struct {
		name    string
		cfg     Config
		wantErr string
	}{
		{
			name: "dev defaults valid",
			cfg: Config{
				DBDriver:           "sqlite",
				Secret:             strongJWT,
				JWTSecretGenerated: true,
			},
		},
		{
			name:    "tls cert without key rejected",
			cfg:     Config{TLSCertFile: "/cert.pem"},
			wantErr: "must be configured together",
		},
		{
			name:    "tls key without cert rejected",
			cfg:     Config{TLSKeyFile: "/key.pem"},
			wantErr: "must be configured together",
		},
		{
			name: "tls pair valid",
			cfg:  Config{TLSCertFile: "/cert.pem", TLSKeyFile: "/key.pem"},
		},
		{
			name: "prod rejects generated jwt secret",
			cfg: Config{
				RequireProductionSecurity: true,
				Secret:                    strongJWT,
				JWTSecretGenerated:        true,
				EncryptionKey:             strongEnc,
			},
			wantErr: "LEDGER_JWT_SECRET",
		},
		{
			name: "prod rejects short jwt secret",
			cfg: Config{
				RequireProductionSecurity: true,
				Secret:                    "short-secret",
				EncryptionKey:             strongEnc,
			},
			wantErr: "LEDGER_JWT_SECRET",
		},
		{
			name: "prod rejects whitespace-padded short jwt secret",
			cfg: Config{
				RequireProductionSecurity: true,
				Secret:                    "   " + strings.Repeat("a", 31) + "   ",
				EncryptionKey:             strongEnc,
			},
			wantErr: "LEDGER_JWT_SECRET",
		},
		{
			name: "prod rejects missing encryption key",
			cfg: Config{
				RequireProductionSecurity: true,
				Secret:                    strongJWT,
				EncryptionKey:             "   ",
			},
			wantErr: "LEDGER_ENCRYPTION_KEY",
		},
		{
			name: "prod sqlite valid with strong secrets",
			cfg: Config{
				RequireProductionSecurity: true,
				DBDriver:                  "sqlite",
				Secret:                    strongJWT,
				EncryptionKey:             strongEnc,
			},
		},
		{
			name: "prod postgres rejects empty password",
			cfg: Config{
				RequireProductionSecurity: true,
				DBDriver:                  "postgres",
				Secret:                    strongJWT,
				EncryptionKey:             strongEnc,
				PGPassword:                "",
			},
			wantErr: "PostgreSQL password",
		},
		{
			name: "prod postgres rejects placeholder password",
			cfg: Config{
				RequireProductionSecurity: true,
				DBDriver:                  "postgres",
				Secret:                    strongJWT,
				EncryptionKey:             strongEnc,
				PGPassword:                "Change-Me",
			},
			wantErr: "PostgreSQL password",
		},
		{
			name: "prod postgres rejects invalid dsn",
			cfg: Config{
				RequireProductionSecurity: true,
				DBDriver:                  "postgres",
				Secret:                    strongJWT,
				EncryptionKey:             strongEnc,
				DBDSN:                     "://bad-dsn",
			},
			wantErr: "LEDGER_DB_DSN is invalid",
		},
		{
			name: "prod postgres rejects dsn without password",
			cfg: Config{
				RequireProductionSecurity: true,
				DBDriver:                  "postgres",
				Secret:                    strongJWT,
				EncryptionKey:             strongEnc,
				DBDSN:                     "postgres://db:5432/ledger",
			},
			wantErr: "PostgreSQL password",
		},
		{
			name: "prod postgres rejects dsn with weak password",
			cfg: Config{
				RequireProductionSecurity: true,
				DBDriver:                  "postgres",
				Secret:                    strongJWT,
				EncryptionKey:             strongEnc,
				DBDSN:                     "postgres://ledger:postgres@db:5432/ledger",
			},
			wantErr: "PostgreSQL password",
		},
		{
			name: "prod postgres valid with discrete password",
			cfg: Config{
				RequireProductionSecurity: true,
				DBDriver:                  "postgres",
				Secret:                    strongJWT,
				EncryptionKey:             strongEnc,
				PGPassword:                strongPG,
			},
		},
		{
			name: "prod postgres valid with dsn password",
			cfg: Config{
				RequireProductionSecurity: true,
				DBDriver:                  "postgres",
				Secret:                    strongJWT,
				EncryptionKey:             strongEnc,
				DBDSN:                     "postgres://ledger:" + strongPG + "@db:5432/ledger?sslmode=require",
			},
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			err := tc.cfg.Validate()
			if tc.wantErr == "" {
				if err != nil {
					t.Fatalf("Validate() unexpected error: %v", err)
				}
				return
			}
			if err == nil {
				t.Fatalf("Validate() = nil, want error containing %q", tc.wantErr)
			}
			if !strings.Contains(err.Error(), tc.wantErr) {
				t.Fatalf("Validate() error = %q, want substring %q", err.Error(), tc.wantErr)
			}
		})
	}
}
