package accounts

import (
	"encoding/json"
	"math"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"

	"sky-ledger/internal/platform/errs"
	"sky-ledger/internal/platform/httpx"
)

const (
	liveFXDefaultURL = "https://open.er-api.com/v6/latest/{base}"
	liveFXCacheTTL   = 6 * time.Hour
	liveFXTimeout    = 5 * time.Second
)

type liveRatesPayload struct {
	BaseCurrency string           `json:"base_currency"`
	UpdatedAt    string           `json:"updated_at"`
	Rates        map[string]int64 `json:"rates"`
}

type erAPIResponse struct {
	Result            string             `json:"result"`
	BaseCode          string             `json:"base_code"`
	TimeLastUpdateUnix int64             `json:"time_last_update_unix"`
	TimeLastUpdateUTC string             `json:"time_last_update_utc"`
	Rates             map[string]float64 `json:"rates"`
}

type liveFXCacheEntry struct {
	payload   liveRatesPayload
	expiresAt time.Time
}

var (
	liveFXMu    sync.RWMutex
	liveFXCache = map[string]liveFXCacheEntry{}
	liveFXHTTP  = &http.Client{Timeout: liveFXTimeout}
)

func buildLiveFXURL(base string) string {
	tmpl := strings.TrimSpace(os.Getenv("LEDGER_FX_API_URL"))
	if tmpl == "" {
		tmpl = liveFXDefaultURL
	}
	if strings.Contains(tmpl, "{base}") {
		return strings.ReplaceAll(tmpl, "{base}", base)
	}
	trimmed := strings.TrimRight(tmpl, "/")
	if strings.HasSuffix(trimmed, "/"+base) {
		return trimmed
	}
	return trimmed + "/" + base
}

func liveFXOfflineError() error {
	return &errs.AppError{Status: 502, Code: "502", Message: "暂时无法获取参考汇率，请检查网络或手动输入"}
}

func liveRates(c *httpx.C) (any, error) {
	base := strings.ToUpper(strings.TrimSpace(c.Query("base")))
	if base == "" {
		base = baseCurrency
	}
	if !currencyCode.MatchString(base) {
		return nil, errs.BadRequest("基准币种无效，须为 3 位大写字母")
	}

	url := buildLiveFXURL(base)
	cacheKey := base + "|" + url
	now := time.Now().UTC()

	liveFXMu.RLock()
	if entry, ok := liveFXCache[cacheKey]; ok && now.Before(entry.expiresAt) {
		liveFXMu.RUnlock()
		return entry.payload, nil
	}
	liveFXMu.RUnlock()

	req, err := http.NewRequestWithContext(c.Request.Context(), http.MethodGet, url, nil)
	if err != nil {
		return nil, liveFXOfflineError()
	}
	resp, err := liveFXHTTP.Do(req)
	if err != nil {
		return nil, liveFXOfflineError()
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, liveFXOfflineError()
	}

	var raw erAPIResponse
	if err := json.NewDecoder(resp.Body).Decode(&raw); err != nil || len(raw.Rates) == 0 {
		return nil, liveFXOfflineError()
	}
	if raw.Result != "" && raw.Result != "success" {
		return nil, liveFXOfflineError()
	}

	converted := map[string]int64{}
	for code, perBase := range raw.Rates {
		code = strings.ToUpper(strings.TrimSpace(code))
		if code == base || !currencyCode.MatchString(code) || perBase <= 0 || math.IsNaN(perBase) || math.IsInf(perBase, 0) {
			continue
		}
		// Upstream returns: 1 base = perBase foreign.
		// We return: 1 foreign = (1 / perBase) base in rate_e8 scale.
		val := math.Round((1.0 / perBase) * 1e8)
		if val < 1 || val > float64(assetMax) {
			continue
		}
		converted[code] = int64(val)
	}
	if len(converted) == 0 {
		return nil, liveFXOfflineError()
	}

	updatedAt := now.Format(time.RFC3339)
	if raw.TimeLastUpdateUnix > 0 {
		updatedAt = time.Unix(raw.TimeLastUpdateUnix, 0).UTC().Format(time.RFC3339)
	} else if raw.TimeLastUpdateUTC != "" {
		if t, err := time.Parse(time.RFC1123Z, raw.TimeLastUpdateUTC); err == nil {
			updatedAt = t.UTC().Format(time.RFC3339)
		}
	}

	payload := liveRatesPayload{
		BaseCurrency: base,
		UpdatedAt:    updatedAt,
		Rates:        converted,
	}

	liveFXMu.Lock()
	liveFXCache[cacheKey] = liveFXCacheEntry{payload: payload, expiresAt: now.Add(liveFXCacheTTL)}
	liveFXMu.Unlock()

	return payload, nil
}
