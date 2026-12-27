package identity

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"sky-ledger/internal/platform/buildinfo"
)

const (
	defaultReleaseAPIURL  = "https://api.github.com/repos/sky121666/sky-ledger/releases/latest"
	defaultReleasePageURL = "https://github.com/sky121666/sky-ledger/releases/latest"
	updateChannelStable   = "stable"
	updateChannelBeta     = "beta"
	updateCacheTTL        = 6 * time.Hour
	updateCheckTimeout    = 5 * time.Second
	maxReleaseBodyBytes   = 1 << 20
	maxReleaseNotesRunes  = 500
)

// UpdateStatus describes the result of GET /api/v1/system/update.
type UpdateStatus struct {
	CurrentVersion string         `json:"current_version"`
	LatestVersion  string         `json:"latest_version"`
	HasUpdate      bool           `json:"has_update"`
	Channel        string         `json:"channel"`
	ReleaseURL     string         `json:"release_url"`
	ReleaseNotes   string         `json:"release_notes"`
	PublishedAt    string         `json:"published_at,omitempty"`
	Assets         *ReleaseAssets `json:"assets,omitempty"`
	CheckedAt      string         `json:"checked_at"`
	Enabled        bool           `json:"enabled"`
	Error          string         `json:"error,omitempty"`
}

type updateCacheEntry struct {
	status    UpdateStatus
	expiresAt time.Time
}

type updateChecker struct {
	enabled   bool
	apiURL    string
	mirrorURL string
	client    *http.Client
	now       func() time.Time

	mu    sync.Mutex
	cache map[string]updateCacheEntry
}

func newUpdateChecker(opts Options) *updateChecker {
	enabled := true
	if opts.UpdateCheckEnabled != nil {
		enabled = *opts.UpdateCheckEnabled
	}
	apiURL := strings.TrimSpace(opts.ReleaseAPIURL)
	if apiURL == "" {
		apiURL = defaultReleaseAPIURL
	}
	mirrorRaw := strings.TrimSpace(opts.UpdateMirrorURL)
	if mirrorRaw == "" {
		mirrorRaw = os.Getenv("LEDGER_UPDATE_MIRROR_URL")
	}
	client := opts.HTTPClient
	if client == nil {
		client = &http.Client{Timeout: updateCheckTimeout}
	}
	nowFn := opts.Now
	if nowFn == nil {
		nowFn = time.Now
	}
	return &updateChecker{
		enabled:   enabled,
		apiURL:    apiURL,
		mirrorURL: normalizeMirrorURL(mirrorRaw),
		client:    client,
		now:       nowFn,
		cache:     make(map[string]updateCacheEntry),
	}
}

func normalizeUpdateChannel(raw string) string {
	if strings.EqualFold(strings.TrimSpace(raw), updateChannelBeta) {
		return updateChannelBeta
	}
	return updateChannelStable
}

func betaReleaseAPIURL(apiURL string) string {
	trimmed := strings.TrimRight(strings.TrimSpace(apiURL), "/")
	if strings.HasSuffix(trimmed, "/releases/latest") {
		return strings.TrimSuffix(trimmed, "/releases/latest") + "/releases?per_page=10"
	}
	if strings.Contains(apiURL, "/releases/latest") {
		return strings.Replace(apiURL, "/releases/latest", "/releases?per_page=10", 1)
	}
	return trimmed + "/releases?per_page=10"
}

func (u *updateChecker) Check(ctx context.Context, channel string, force bool) UpdateStatus {
	ch := normalizeUpdateChannel(channel)
	now := u.now().UTC()
	current := buildinfo.Current().Version
	if !u.enabled {
		return UpdateStatus{
			CurrentVersion: current,
			HasUpdate:      false,
			Channel:        ch,
			CheckedAt:      now.Format(time.RFC3339),
			Enabled:        false,
		}
	}
	if !force {
		u.mu.Lock()
		if entry, ok := u.cache[ch]; ok && now.Before(entry.expiresAt) {
			hit := cloneUpdateStatus(entry.status)
			hit.CurrentVersion = current
			u.mu.Unlock()
			return hit
		}
		u.mu.Unlock()
	}

	status := u.fetch(ctx, ch, current, now)
	if status.Error == "" {
		u.mu.Lock()
		u.cache[ch] = updateCacheEntry{
			status:    cloneUpdateStatus(status),
			expiresAt: now.Add(updateCacheTTL),
		}
		u.mu.Unlock()
	}
	return status
}

func (u *updateChecker) fetch(ctx context.Context, channel, current string, now time.Time) UpdateStatus {
	out := UpdateStatus{
		CurrentVersion: current,
		HasUpdate:      false,
		Channel:        channel,
		CheckedAt:      now.Format(time.RFC3339),
		Enabled:        true,
	}
	targetURL := u.apiURL
	if channel == updateChannelBeta {
		targetURL = betaReleaseAPIURL(u.apiURL)
	}

	reqCtx, cancel := context.WithTimeout(ctx, updateCheckTimeout)
	defer cancel()

	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, targetURL, nil)
	if err != nil {
		out.Error = "更新源地址无效"
		return out
	}
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("User-Agent", "sky-ledger/"+current)

	resp, err := u.client.Do(req)
	if err != nil {
		out.Error = "无法连接到更新服务"
		return out
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		out.Error = fmt.Sprintf("更新服务返回状态 %d", resp.StatusCode)
		return out
	}

	var rel githubRelease
	body := io.LimitReader(resp.Body, maxReleaseBodyBytes)
	if channel == updateChannelBeta {
		var list []githubRelease
		if err := json.NewDecoder(body).Decode(&list); err != nil {
			out.Error = "更新信息解析失败"
			return out
		}
		best, ok := selectHighestRelease(list)
		if !ok {
			out.Error = "未找到有效版本号"
			return out
		}
		rel = best
	} else {
		if err := json.NewDecoder(body).Decode(&rel); err != nil {
			out.Error = "更新信息解析失败"
			return out
		}
	}

	latest := normalizeVersionTag(rel.TagName)
	if latest == "" {
		out.Error = "未找到有效版本号"
		return out
	}

	out.LatestVersion = latest
	out.ReleaseURL = sanitizeReleaseURL(rel.HTMLURL)
	out.ReleaseNotes = truncateRunes(strings.TrimSpace(rel.Body), maxReleaseNotesRunes)
	out.PublishedAt = strings.TrimSpace(rel.PublishedAt)
	out.Assets = matchReleaseAssets(rel.Assets, u.mirrorURL)

	cmp, err := compareSemver(latest, current)
	if err != nil {
		out.Error = "版本号格式无效"
		return out
	}
	out.HasUpdate = cmp > 0
	return out
}

func normalizeVersionTag(raw string) string {
	s := strings.TrimSpace(raw)
	return strings.TrimPrefix(strings.TrimPrefix(s, "v"), "V")
}

func sanitizeReleaseURL(raw string) string {
	s := strings.TrimSpace(raw)
	u, err := url.Parse(s)
	if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Host == "" {
		return defaultReleasePageURL
	}
	return u.String()
}

func truncateRunes(s string, max int) string {
	if utf8.RuneCountInString(s) <= max {
		return s
	}
	r := []rune(s)
	return string(r[:max]) + "…"
}
