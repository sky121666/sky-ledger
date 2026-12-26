package identity

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"sky-ledger/internal/platform/buildinfo"
)

const (
	defaultReleaseAPIURL  = "https://api.github.com/repos/sky121666/sky-ledger/releases/latest"
	defaultReleasePageURL = "https://github.com/sky121666/sky-ledger/releases/latest"
	updateCacheTTL        = 6 * time.Hour
	updateCheckTimeout    = 5 * time.Second
	maxReleaseBodyBytes   = 1 << 20
	maxReleaseNotesRunes  = 500
)

// UpdateStatus describes the result of GET /api/v1/system/update.
type UpdateStatus struct {
	CurrentVersion string `json:"current_version"`
	LatestVersion  string `json:"latest_version"`
	HasUpdate      bool   `json:"has_update"`
	ReleaseURL     string `json:"release_url"`
	ReleaseNotes   string `json:"release_notes"`
	CheckedAt      string `json:"checked_at"`
	Enabled        bool   `json:"enabled"`
	Error          string `json:"error,omitempty"`
}

type updateChecker struct {
	enabled bool
	apiURL  string
	client  *http.Client
	now     func() time.Time

	mu        sync.Mutex
	cached    *UpdateStatus
	expiresAt time.Time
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
	client := opts.HTTPClient
	if client == nil {
		client = &http.Client{Timeout: updateCheckTimeout}
	}
	nowFn := opts.Now
	if nowFn == nil {
		nowFn = time.Now
	}
	return &updateChecker{
		enabled: enabled,
		apiURL:  apiURL,
		client:  client,
		now:     nowFn,
	}
}

func (u *updateChecker) Check(ctx context.Context, force bool) UpdateStatus {
	now := u.now().UTC()
	current := buildinfo.Current().Version
	if !u.enabled {
		return UpdateStatus{
			CurrentVersion: current,
			HasUpdate:      false,
			CheckedAt:      now.Format(time.RFC3339),
			Enabled:        false,
		}
	}
	if !force {
		u.mu.Lock()
		if u.cached != nil && now.Before(u.expiresAt) {
			hit := *u.cached
			hit.CurrentVersion = current
			u.mu.Unlock()
			return hit
		}
		u.mu.Unlock()
	}

	status := u.fetch(ctx, current, now)
	if status.Error == "" {
		u.mu.Lock()
		copied := status
		u.cached = &copied
		u.expiresAt = now.Add(updateCacheTTL)
		u.mu.Unlock()
	}
	return status
}

func (u *updateChecker) fetch(ctx context.Context, current string, now time.Time) UpdateStatus {
	out := UpdateStatus{
		CurrentVersion: current,
		HasUpdate:      false,
		CheckedAt:      now.Format(time.RFC3339),
		Enabled:        true,
	}
	reqCtx, cancel := context.WithTimeout(ctx, updateCheckTimeout)
	defer cancel()

	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, u.apiURL, nil)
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

	var payload struct {
		TagName string `json:"tag_name"`
		HTMLURL string `json:"html_url"`
		Body    string `json:"body"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, maxReleaseBodyBytes)).Decode(&payload); err != nil {
		out.Error = "更新信息解析失败"
		return out
	}

	latest := strings.TrimSpace(payload.TagName)
	latest = strings.TrimPrefix(strings.TrimPrefix(latest, "v"), "V")
	if latest == "" {
		out.Error = "未找到有效版本号"
		return out
	}

	out.LatestVersion = latest
	out.ReleaseURL = sanitizeReleaseURL(payload.HTMLURL)
	out.ReleaseNotes = truncateRunes(strings.TrimSpace(payload.Body), maxReleaseNotesRunes)

	cmp, err := compareSemver(latest, current)
	if err != nil {
		out.Error = "版本号格式无效"
		return out
	}
	out.HasUpdate = cmp > 0
	return out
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

type semver struct {
	major, minor, patch uint64
	pre                 []string
}

func parseSemver(raw string) (semver, error) {
	s := strings.TrimSpace(raw)
	if len(s) > 0 && (s[0] == 'v' || s[0] == 'V') {
		s = s[1:]
	}
	if idx := strings.IndexByte(s, '+'); idx >= 0 {
		s = s[:idx]
	}
	var pre []string
	if idx := strings.IndexByte(s, '-'); idx >= 0 {
		rest := s[idx+1:]
		if rest == "" {
			return semver{}, errors.New("empty prerelease")
		}
		pre = strings.Split(rest, ".")
		s = s[:idx]
	}
	parts := strings.Split(s, ".")
	if len(parts) != 3 {
		return semver{}, errors.New("invalid semver")
	}
	major, err := strconv.ParseUint(parts[0], 10, 64)
	if err != nil {
		return semver{}, err
	}
	minor, err := strconv.ParseUint(parts[1], 10, 64)
	if err != nil {
		return semver{}, err
	}
	patch, err := strconv.ParseUint(parts[2], 10, 64)
	if err != nil {
		return semver{}, err
	}
	return semver{major: major, minor: minor, patch: patch, pre: pre}, nil
}

func compareSemver(aRaw, bRaw string) (int, error) {
	a, err := parseSemver(aRaw)
	if err != nil {
		return 0, err
	}
	b, err := parseSemver(bRaw)
	if err != nil {
		return 0, err
	}
	if a.major != b.major {
		return cmpUint(a.major, b.major), nil
	}
	if a.minor != b.minor {
		return cmpUint(a.minor, b.minor), nil
	}
	if a.patch != b.patch {
		return cmpUint(a.patch, b.patch), nil
	}
	if len(a.pre) == 0 && len(b.pre) == 0 {
		return 0, nil
	}
	if len(a.pre) == 0 {
		return 1, nil
	}
	if len(b.pre) == 0 {
		return -1, nil
	}
	for i := 0; i < len(a.pre) && i < len(b.pre); i++ {
		if a.pre[i] == b.pre[i] {
			continue
		}
		an, aErr := strconv.ParseUint(a.pre[i], 10, 64)
		bn, bErr := strconv.ParseUint(b.pre[i], 10, 64)
		switch {
		case aErr == nil && bErr == nil:
			return cmpUint(an, bn), nil
		case aErr == nil:
			return -1, nil
		case bErr == nil:
			return 1, nil
		default:
			return strings.Compare(a.pre[i], b.pre[i]), nil
		}
	}
	return cmpUint(uint64(len(a.pre)), uint64(len(b.pre))), nil
}

func cmpUint(a, b uint64) int {
	if a < b {
		return -1
	}
	if a > b {
		return 1
	}
	return 0
}
