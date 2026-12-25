package main

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
)

const (
	envURL    = "SKYLEDGER_URL"
	envToken  = "SKYLEDGER_TOKEN"
	envBook   = "SKYLEDGER_BOOK"
	envConfig = "SKYLEDGER_CONFIG"
)

// Config holds connection and authentication settings for skyledger.
type Config struct {
	URL   string `json:"url"`
	Token string `json:"token,omitempty"`
	Book  string `json:"book,omitempty"`
}

func defaultConfigPath(getenv func(string) string) (string, error) {
	if getenv != nil {
		if custom := strings.TrimSpace(getenv(envConfig)); custom != "" {
			return custom, nil
		}
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(home, ".config", "skyledger", "config.json"), nil
}

func readConfigFile(path string) (Config, error) {
	var cfg Config
	if strings.TrimSpace(path) == "" {
		return cfg, nil
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return cfg, nil
		}
		return cfg, err
	}
	if len(strings.TrimSpace(string(raw))) == 0 {
		return cfg, nil
	}
	if err := json.Unmarshal(raw, &cfg); err != nil {
		return cfg, err
	}
	cfg.URL = normalizeURL(cfg.URL)
	cfg.Token = strings.TrimSpace(cfg.Token)
	cfg.Book = strings.TrimSpace(cfg.Book)
	return cfg, nil
}

func loadConfig(path string, getenv func(string) string) (Config, error) {
	cfg, err := readConfigFile(path)
	if err != nil {
		return Config{}, err
	}
	if getenv != nil {
		if v := strings.TrimSpace(getenv(envURL)); v != "" {
			cfg.URL = normalizeURL(v)
		}
		if v := strings.TrimSpace(getenv(envToken)); v != "" {
			cfg.Token = v
		}
		if v := strings.TrimSpace(getenv(envBook)); v != "" {
			cfg.Book = v
		}
	}
	return cfg, nil
}

func saveConfig(path string, cfg Config) error {
	cfg.URL = normalizeURL(cfg.URL)
	cfg.Token = strings.TrimSpace(cfg.Token)
	cfg.Book = strings.TrimSpace(cfg.Book)

	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	data, err := json.MarshalIndent(cfg, "", "  ")
	if err != nil {
		return err
	}
	data = append(data, '\n')
	if err := os.WriteFile(path, data, 0o600); err != nil {
		return err
	}
	return os.Chmod(path, 0o600)
}

func normalizeURL(raw string) string {
	return strings.TrimRight(strings.TrimSpace(raw), "/")
}
