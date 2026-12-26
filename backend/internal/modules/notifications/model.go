package notifications

import (
	"encoding/json"
	"net/url"
	"strconv"
	"strings"

	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

const validTypes = "wecom dingtalk feishu email wechat_mp bark webhook telegram"
const validEvents = "budget_alert inventory_expiry liability_due daily_summary"

var secretKeys = map[string]bool{
	"webhook_url":    true,
	"secret":         true,
	"corp_secret":    true,
	"password":       true,
	"app_secret":     true,
	"push_token":     true,
	"device_key":     true,
	"bot_token":      true,
	"bearer_token":   true,
	"custom_headers": true,
}

type Channel struct {
	ID            int64          `json:"id"`
	Type          string         `json:"type"`
	Name          string         `json:"name"`
	Enabled       bool           `json:"enabled"`
	Events        []string       `json:"events"`
	ScheduleHour  int            `json:"schedule_hour"`
	Config        map[string]any `json:"config"`
	HasSecret     bool           `json:"has_secret"`
	SecretPreview string         `json:"secret_preview"`
	LastStatus    string         `json:"last_status"`
	LastError     string         `json:"last_error"`
	LastSentAt    string         `json:"last_sent_at"`
	CreatedAt     string         `json:"created_at"`
	UpdatedAt     string         `json:"updated_at"`
}

type ChannelInput struct {
	Type         string         `json:"type"`
	Name         string         `json:"name"`
	Enabled      *bool          `json:"enabled"`
	Events       []string       `json:"events"`
	ScheduleHour *int           `json:"schedule_hour"`
	Config       map[string]any `json:"config"`
}

type Log struct {
	ID          int64  `json:"id"`
	ChannelID   int64  `json:"channel_id"`
	ChannelName string `json:"channel_name"`
	ChannelType string `json:"channel_type"`
	Event       string `json:"event"`
	Title       string `json:"title"`
	Status      string `json:"status"`
	Error       string `json:"error"`
	LatencyMs   int64  `json:"latency_ms"`
	CreatedAt   string `json:"created_at"`
}

type DispatchResult struct {
	Total   int `json:"total"`
	Sent    int `json:"sent"`
	Failed  int `json:"failed"`
	Skipped int `json:"skipped"`
}

func cfgStr(cfg map[string]any, key string) string {
	v, ok := cfg[key]
	if !ok || v == nil {
		return ""
	}
	switch s := v.(type) {
	case string:
		return strings.TrimSpace(s)
	case json.Number:
		return s.String()
	case float64:
		return strconv.FormatInt(int64(s), 10)
	case int:
		return strconv.Itoa(s)
	case int64:
		return strconv.FormatInt(s, 10)
	default:
		return ""
	}
}

func cfgInt(cfg map[string]any, key string, fallback int) int {
	s := cfgStr(cfg, key)
	if s == "" {
		return fallback
	}
	n, err := strconv.Atoi(s)
	if err != nil {
		return fallback
	}
	return n
}

func cfgBool(cfg map[string]any, key string) bool {
	if b, ok := cfg[key].(bool); ok {
		return b
	}
	return false
}

func maskValue(s string) string {
	if s == "" {
		return ""
	}
	if len(s) <= 4 {
		return "****"
	}
	return "****" + s[len(s)-4:]
}

func redactConfig(cfg map[string]any) (map[string]any, bool, string) {
	safe := map[string]any{}
	hasSecret := false
	preview := ""
	order := []string{"webhook_url", "corp_secret", "password", "app_secret", "push_token", "device_key", "bot_token", "bearer_token", "secret"}
	for k, v := range cfg {
		if secretKeys[k] {
			if cfgStr(cfg, k) != "" {
				hasSecret = true
			}
			safe[k] = ""
			continue
		}
		safe[k] = v
	}
	for _, k := range order {
		if s := cfgStr(cfg, k); s != "" {
			preview = maskValue(s)
			break
		}
	}
	return safe, hasSecret, preview
}

func mergeSecrets(oldCfg, newCfg map[string]any) map[string]any {
	out := map[string]any{}
	for k, v := range newCfg {
		out[k] = v
	}
	for k := range secretKeys {
		if cfgStr(out, k) == "" {
			if prev := cfgStr(oldCfg, k); prev != "" {
				out[k] = prev
			}
		}
	}
	return out
}

func sanitizeError(msg string, cfg map[string]any) string {
	out := strings.TrimSpace(msg)
	for k := range secretKeys {
		if s := cfgStr(cfg, k); s != "" {
			out = strings.ReplaceAll(out, s, "***")
		}
	}
	if len(out) > 240 {
		out = out[:240]
	}
	return out
}

func validHTTPURL(raw string) bool {
	u, err := url.Parse(raw)
	return err == nil && (u.Scheme == "http" || u.Scheme == "https") && u.Host != ""
}

func validHTTPSURL(raw string) bool {
	if hasCRLF(raw) {
		return false
	}
	u, err := url.Parse(raw)
	return err == nil && u.Scheme == "https" && u.Host != "" && u.User == nil && u.RawQuery == "" && u.Fragment == ""
}

func validTelegramToken(raw string) bool {
	return raw != "" && !strings.ContainsAny(raw, " \t\r\n/?#")
}

func validTelegramChatID(raw string) bool {
	if raw == "" || hasCRLF(raw) {
		return false
	}
	if strings.HasPrefix(raw, "@") {
		if len(raw) < 2 {
			return false
		}
		for _, r := range raw[1:] {
			if !((r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '_') {
				return false
			}
		}
		return true
	}
	_, err := strconv.ParseInt(raw, 10, 64)
	return err == nil
}

func hasCRLF(s string) bool {
	return strings.ContainsAny(s, "\r\n")
}

func validateChannel(typ, name string, events []string, hour int, cfg map[string]any) error {
	if !httpx.In(typ, validTypes) || strings.TrimSpace(name) == "" {
		return errs.Invalid()
	}
	if hour < -1 || hour > 23 {
		return errs.Invalid()
	}
	for _, ev := range events {
		if !httpx.In(ev, validEvents) {
			return errs.Invalid()
		}
	}
	switch typ {
	case "wecom":
		if cfgStr(cfg, "mode") == "app" {
			if cfgStr(cfg, "corp_id") == "" || cfgStr(cfg, "agent_id") == "" || cfgStr(cfg, "corp_secret") == "" {
				return errs.Invalid()
			}
			return nil
		}
		if !validHTTPURL(cfgStr(cfg, "webhook_url")) {
			return errs.Invalid()
		}
	case "dingtalk", "feishu":
		if !validHTTPURL(cfgStr(cfg, "webhook_url")) {
			return errs.Invalid()
		}
	case "bark":
		server := cfgStr(cfg, "server_url")
		if server == "" {
			server = "https://api.day.app"
		}
		if !validHTTPURL(server) || cfgStr(cfg, "device_key") == "" {
			return errs.Invalid()
		}
	case "webhook":
		if !validHTTPURL(cfgStr(cfg, "webhook_url")) {
			return errs.Invalid()
		}
		method := strings.ToUpper(cfgStr(cfg, "method"))
		if method != "" && method != "POST" && method != "GET" {
			return errs.Invalid()
		}
		if raw := cfgStr(cfg, "custom_headers"); raw != "" {
			if _, err := parseCustomHeaders(raw); err != nil {
				return errs.Invalid()
			}
		}
	case "email":
		host, port, to := cfgStr(cfg, "smtp_host"), cfgInt(cfg, "smtp_port", 0), cfgStr(cfg, "to_addrs")
		from := cfgStr(cfg, "from_addr")
		if host == "" || port < 1 || port > 65535 || to == "" || hasCRLF(host) || hasCRLF(to) || hasCRLF(from) {
			return errs.Invalid()
		}
		if from == "" && cfgStr(cfg, "username") == "" {
			return errs.Invalid()
		}
	case "wechat_mp":
		if cfgStr(cfg, "mode") == "bridge" {
			if !httpx.In(cfgStr(cfg, "bridge_provider"), "wxpusher pushplus serverchan") || cfgStr(cfg, "push_token") == "" {
				return errs.Invalid()
			}
			if cfgStr(cfg, "bridge_provider") == "wxpusher" && cfgStr(cfg, "uid") == "" {
				return errs.Invalid()
			}
			return nil
		}
		if cfgStr(cfg, "app_id") == "" || cfgStr(cfg, "app_secret") == "" || cfgStr(cfg, "template_id") == "" || cfgStr(cfg, "open_id") == "" {
			return errs.Invalid()
		}
		if jump := cfgStr(cfg, "jump_url"); jump != "" && !validHTTPURL(jump) {
			return errs.Invalid()
		}
	case "telegram":
		if !validTelegramToken(cfgStr(cfg, "bot_token")) || !validTelegramChatID(cfgStr(cfg, "chat_id")) {
			return errs.Invalid()
		}
		if apiBase := cfgStr(cfg, "api_base"); apiBase != "" && !validHTTPSURL(apiBase) {
			return errs.Invalid()
		}
	}
	return nil
}
