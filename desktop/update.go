package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"math"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/egoist/mygo"
)

var currentVersion = "2.2.1"

const (
	defaultReleaseAPIURL  = "https://api.github.com/repos/sky121666/sky-ledger/releases/latest"
	defaultReleasePageURL = "https://github.com/sky121666/sky-ledger/releases/latest"
	updateChannelStable   = "stable"
	updateChannelBeta     = "beta"
	updateCheckTimeout    = 5 * time.Second
	maxReleaseBodyBytes   = 1 << 20
	maxReleaseNotesRunes  = 500
)

// ReleaseAsset describes a platform-matched downloadable release artifact.
type ReleaseAsset struct {
	Name   string `json:"name"`
	URL    string `json:"url"`
	Size   int64  `json:"size"`
	SHA256 string `json:"sha256,omitempty"`
}

// ReleaseAssets groups downloadable artifacts by platform.
type ReleaseAssets struct {
	AndroidAPK *ReleaseAsset `json:"android_apk,omitempty"`
	IOSIPA     *ReleaseAsset `json:"ios_ipa,omitempty"`
	MacOSDMG   *ReleaseAsset `json:"macos_dmg,omitempty"`
	WindowsEXE *ReleaseAsset `json:"windows_exe,omitempty"`
}

// UpdateInfo describes the latest release check result exposed to the frontend.
type UpdateInfo struct {
	Current       string         `json:"current"`
	Latest        string         `json:"latest"`
	HasUpdate     bool           `json:"has_update"`
	URL           string         `json:"url"`
	Notes         string         `json:"notes"`
	PublishedAt   string         `json:"published_at,omitempty"`
	Channel       string         `json:"channel"`
	CanAutoUpdate bool           `json:"can_auto_update"`
	RolledBack    string         `json:"rolled_back,omitempty"`
	Assets        *ReleaseAssets `json:"assets,omitempty"`
}

// UpdateProgress is broadcast on "ledger:update-progress" while installing an update.
type UpdateProgress struct {
	Stage      string  `json:"stage"`
	Percent    float64 `json:"percent"`
	Downloaded int64   `json:"downloaded"`
	Total      int64   `json:"total"`
	Error      string  `json:"error,omitempty"`
}

// InstallUpdateResult describes the outcome of Desktop.InstallUpdate().
type InstallUpdateResult struct {
	Status  string `json:"status"`
	Version string `json:"version,omitempty"`
	URL     string `json:"url,omitempty"`
}

var updateProgressEvent = mygo.NewEvent[UpdateProgress]("ledger:update-progress")

func broadcastUpdateProgress(p UpdateProgress) {
	if err := updateProgressEvent.Broadcast(p); err != nil {
		log.Printf("ledger:update-progress (%s): %v", p.Stage, err)
	}
}

type pendingUpdateHandle interface {
	Version() string
	Install(ctx context.Context, progress func(downloaded, total int64)) error
}

type updateRunner interface {
	Enabled() bool
	RolledBack() string
	SetPrereleases(on bool)
	Check(ctx context.Context) (pendingUpdateHandle, error)
	Relaunch()
}

type mygoPendingUpdate struct {
	up *mygo.Update
}

func (u *mygoPendingUpdate) Version() string { return u.up.Version }

func (u *mygoPendingUpdate) Install(ctx context.Context, progress func(downloaded, total int64)) error {
	return u.up.Install(ctx, progress)
}

type mygoUpdaterRunner struct{}

func (mygoUpdaterRunner) Enabled() bool          { return mygo.Updater.Enabled() }
func (mygoUpdaterRunner) RolledBack() string     { return mygo.Updater.RolledBack() }
func (mygoUpdaterRunner) SetPrereleases(on bool) { mygo.Updater.SetPrereleases(on) }
func (mygoUpdaterRunner) Relaunch()              { mygo.App.Relaunch() }

func (mygoUpdaterRunner) Check(ctx context.Context) (pendingUpdateHandle, error) {
	up, err := mygo.Updater.Check(ctx)
	if err != nil || up == nil {
		return nil, err
	}
	return &mygoPendingUpdate{up: up}, nil
}

type semver struct {
	major      uint64
	minor      uint64
	patch      uint64
	prerelease []string
}

func normalizeUpdateChannel(channel string) string {
	if strings.EqualFold(strings.TrimSpace(channel), updateChannelBeta) {
		return updateChannelBeta
	}
	return updateChannelStable
}

func isASCIIAlphaNumOrHyphen(c byte) bool {
	return (c >= '0' && c <= '9') || (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || c == '-'
}

func isAllDigits(s string) bool {
	if s == "" {
		return false
	}
	for i := 0; i < len(s); i++ {
		if s[i] < '0' || s[i] > '9' {
			return false
		}
	}
	return true
}

func parseUintPart(s string) (uint64, error) {
	if !isAllDigits(s) || (len(s) > 1 && s[0] == '0') {
		return 0, fmt.Errorf("invalid numeric version segment %q", s)
	}
	return strconv.ParseUint(s, 10, 64)
}

func validateDotIdentifiers(raw string, checkNumericLeadingZero bool) ([]string, error) {
	if raw == "" {
		return nil, errors.New("empty version suffix")
	}
	parts := strings.Split(raw, ".")
	for _, part := range parts {
		if part == "" {
			return nil, fmt.Errorf("empty identifier in %q", raw)
		}
		for i := 0; i < len(part); i++ {
			if !isASCIIAlphaNumOrHyphen(part[i]) {
				return nil, fmt.Errorf("invalid character in identifier %q", part)
			}
		}
		if checkNumericLeadingZero && isAllDigits(part) && len(part) > 1 && part[0] == '0' {
			return nil, fmt.Errorf("leading zero in numeric prerelease identifier %q", part)
		}
	}
	return parts, nil
}

func parseSemver(raw string) (semver, error) {
	s := strings.TrimSpace(raw)
	if len(s) > 0 && (s[0] == 'v' || s[0] == 'V') {
		s = s[1:]
	}
	if s == "" {
		return semver{}, fmt.Errorf("invalid semver %q", raw)
	}
	if idx := strings.IndexByte(s, '+'); idx >= 0 {
		build := s[idx+1:]
		if strings.IndexByte(build, '+') >= 0 {
			return semver{}, fmt.Errorf("invalid build metadata in %q", raw)
		}
		if _, err := validateDotIdentifiers(build, false); err != nil {
			return semver{}, fmt.Errorf("invalid build metadata in %q: %w", raw, err)
		}
		s = s[:idx]
	}
	var pre []string
	if idx := strings.IndexByte(s, '-'); idx >= 0 {
		var err error
		pre, err = validateDotIdentifiers(s[idx+1:], true)
		if err != nil {
			return semver{}, fmt.Errorf("invalid prerelease in %q: %w", raw, err)
		}
		s = s[:idx]
	}
	core := strings.Split(s, ".")
	if len(core) != 3 {
		return semver{}, fmt.Errorf("invalid semver %q: expected MAJOR.MINOR.PATCH", raw)
	}
	major, err := parseUintPart(core[0])
	if err != nil {
		return semver{}, fmt.Errorf("invalid major version in %q: %w", raw, err)
	}
	minor, err := parseUintPart(core[1])
	if err != nil {
		return semver{}, fmt.Errorf("invalid minor version in %q: %w", raw, err)
	}
	patch, err := parseUintPart(core[2])
	if err != nil {
		return semver{}, fmt.Errorf("invalid patch version in %q: %w", raw, err)
	}
	return semver{major: major, minor: minor, patch: patch, prerelease: pre}, nil
}

func compareUint(a, b uint64) int {
	switch {
	case a < b:
		return -1
	case a > b:
		return 1
	default:
		return 0
	}
}

func compareNumericStrings(a, b string) int {
	if len(a) != len(b) {
		if len(a) < len(b) {
			return -1
		}
		return 1
	}
	return strings.Compare(a, b)
}

func compareSemver(a, b semver) int {
	if c := compareUint(a.major, b.major); c != 0 {
		return c
	}
	if c := compareUint(a.minor, b.minor); c != 0 {
		return c
	}
	if c := compareUint(a.patch, b.patch); c != 0 {
		return c
	}
	if len(a.prerelease) == 0 && len(b.prerelease) == 0 {
		return 0
	}
	if len(a.prerelease) == 0 {
		return 1
	}
	if len(b.prerelease) == 0 {
		return -1
	}
	limit := len(a.prerelease)
	if len(b.prerelease) < limit {
		limit = len(b.prerelease)
	}
	for i := 0; i < limit; i++ {
		ai, bi := a.prerelease[i], b.prerelease[i]
		if ai == bi {
			continue
		}
		aNum, bNum := isAllDigits(ai), isAllDigits(bi)
		switch {
		case aNum && bNum:
			return compareNumericStrings(ai, bi)
		case aNum:
			return -1
		case bNum:
			return 1
		default:
			return strings.Compare(ai, bi)
		}
	}
	switch {
	case len(a.prerelease) < len(b.prerelease):
		return -1
	case len(a.prerelease) > len(b.prerelease):
		return 1
	default:
		return 0
	}
}

func compareVersions(current, latest string) (int, error) {
	cur, err := parseSemver(current)
	if err != nil {
		return 0, fmt.Errorf("parse current version: %w", err)
	}
	lat, err := parseSemver(latest)
	if err != nil {
		return 0, fmt.Errorf("parse latest version: %w", err)
	}
	return compareSemver(cur, lat), nil
}

func sanitizeReleaseURL(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return defaultReleasePageURL
	}
	u, err := url.Parse(trimmed)
	if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Host == "" {
		return defaultReleasePageURL
	}
	return trimmed
}

func sanitizeAssetURL(raw string) string {
	trimmed := strings.TrimSpace(raw)
	u, err := url.Parse(trimmed)
	if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Host == "" {
		return ""
	}
	return applyMirrorURL(trimmed)
}

func applyMirrorURL(raw string) string {
	mirror := strings.TrimSpace(os.Getenv("LEDGER_UPDATE_MIRROR_URL"))
	if mirror == "" {
		return raw
	}
	u, err := url.Parse(mirror)
	if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Host == "" {
		return raw
	}
	if !strings.HasPrefix(raw, "https://github.com/") && !strings.HasPrefix(raw, "https://objects.githubusercontent.com/") {
		return raw
	}
	return strings.TrimRight(mirror, "/") + "/" + raw
}

func formatReleaseNotes(notes string) string {
	trimmed := strings.TrimSpace(notes)
	if utf8.RuneCountInString(trimmed) <= maxReleaseNotesRunes {
		return trimmed
	}
	runes := []rune(trimmed)
	return string(runes[:maxReleaseNotesRunes]) + "…"
}

func resolveReleaseAPIURL(endpoint, channel string) string {
	base := strings.TrimSpace(endpoint)
	if base == "" {
		if envURL := strings.TrimSpace(os.Getenv("LEDGER_RELEASE_API_URL")); envURL != "" {
			base = envURL
		} else {
			base = defaultReleaseAPIURL
		}
	}
	if normalizeUpdateChannel(channel) == updateChannelBeta && strings.HasSuffix(base, "/releases/latest") {
		return strings.TrimSuffix(base, "/releases/latest") + "/releases?per_page=10"
	}
	return base
}

type githubReleaseAsset struct {
	Name               string `json:"name"`
	BrowserDownloadURL string `json:"browser_download_url"`
	Size               int64  `json:"size"`
	Digest             string `json:"digest"`
}

type githubReleasePayload struct {
	TagName     string               `json:"tag_name"`
	HTMLURL     string               `json:"html_url"`
	Body        string               `json:"body"`
	PublishedAt string               `json:"published_at"`
	Draft       bool                 `json:"draft"`
	Prerelease  bool                 `json:"prerelease"`
	Assets      []githubReleaseAsset `json:"assets"`
}

func extractSHA256Digest(digest string) string {
	trimmed := strings.TrimSpace(digest)
	if len(trimmed) > 7 && strings.EqualFold(trimmed[:7], "sha256:") {
		return strings.ToLower(strings.TrimSpace(trimmed[7:]))
	}
	return ""
}

func matchReleaseAssets(raw []githubReleaseAsset) *ReleaseAssets {
	var assets ReleaseAssets
	var fallbackAPK, fallbackEXE *ReleaseAsset
	for _, item := range raw {
		name := strings.TrimSpace(item.Name)
		dlURL := sanitizeAssetURL(item.BrowserDownloadURL)
		if name == "" || dlURL == "" {
			continue
		}
		asset := &ReleaseAsset{
			Name:   name,
			URL:    dlURL,
			Size:   item.Size,
			SHA256: extractSHA256Digest(item.Digest),
		}
		lower := strings.ToLower(name)
		switch {
		case strings.HasSuffix(lower, "-arm64.apk"):
			if assets.AndroidAPK == nil {
				assets.AndroidAPK = asset
			}
		case strings.HasSuffix(lower, ".apk"):
			if fallbackAPK == nil {
				fallbackAPK = asset
			}
		case strings.HasSuffix(lower, ".ipa"):
			if assets.IOSIPA == nil {
				assets.IOSIPA = asset
			}
		case strings.HasSuffix(lower, ".dmg"):
			if assets.MacOSDMG == nil {
				assets.MacOSDMG = asset
			}
		case strings.HasSuffix(lower, "setup.exe"):
			if assets.WindowsEXE == nil {
				assets.WindowsEXE = asset
			}
		case strings.HasSuffix(lower, ".exe"):
			if fallbackEXE == nil {
				fallbackEXE = asset
			}
		}
	}
	if assets.AndroidAPK == nil {
		assets.AndroidAPK = fallbackAPK
	}
	if assets.WindowsEXE == nil {
		assets.WindowsEXE = fallbackEXE
	}
	if assets.AndroidAPK == nil && assets.IOSIPA == nil && assets.MacOSDMG == nil && assets.WindowsEXE == nil {
		return nil
	}
	return &assets
}

func selectReleasePayload(body []byte, channel string) (githubReleasePayload, error) {
	trimmed := strings.TrimSpace(string(body))
	if strings.HasPrefix(trimmed, "[") {
		var list []githubReleasePayload
		if err := json.Unmarshal(body, &list); err != nil {
			return githubReleasePayload{}, fmt.Errorf("parse releases list json: %w", err)
		}
		var best githubReleasePayload
		var bestVer semver
		found := false
		allowPre := normalizeUpdateChannel(channel) == updateChannelBeta
		for _, item := range list {
			if item.Draft {
				continue
			}
			if !allowPre && item.Prerelease {
				continue
			}
			v, err := parseSemver(item.TagName)
			if err != nil {
				continue
			}
			if !found || compareSemver(bestVer, v) < 0 {
				best = item
				bestVer = v
				found = true
			}
		}
		if !found {
			return githubReleasePayload{}, errors.New("no matching release found")
		}
		return best, nil
	}
	var payload githubReleasePayload
	if err := json.Unmarshal(body, &payload); err != nil {
		return githubReleasePayload{}, fmt.Errorf("parse latest release json: %w", err)
	}
	return payload, nil
}

func checkUpdate(ctx context.Context, endpoint, current string, client *http.Client) (UpdateInfo, error) {
	return checkUpdateForChannel(ctx, endpoint, current, updateChannelStable, client)
}

func checkUpdateForChannel(ctx context.Context, endpoint, current, channel string, client *http.Client) (UpdateInfo, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	ctx, cancel := context.WithTimeout(ctx, updateCheckTimeout)
	defer cancel()
	if client == nil {
		client = &http.Client{Timeout: updateCheckTimeout}
	}
	normChannel := normalizeUpdateChannel(channel)
	endpoint = resolveReleaseAPIURL(endpoint, normChannel)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return UpdateInfo{}, fmt.Errorf("build release check request: %w", err)
	}
	cur := strings.TrimSpace(current)
	uaVersion := strings.TrimPrefix(strings.TrimPrefix(cur, "v"), "V")
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("User-Agent", "sky-ledger-desktop/"+uaVersion)

	resp, err := client.Do(req)
	if err != nil {
		return UpdateInfo{}, fmt.Errorf("request latest release: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return UpdateInfo{}, fmt.Errorf("release check failed: HTTP %d", resp.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, maxReleaseBodyBytes+1))
	if err != nil {
		return UpdateInfo{}, fmt.Errorf("read latest release response: %w", err)
	}
	if len(body) > maxReleaseBodyBytes {
		return UpdateInfo{}, errors.New("release check response exceeds size limit")
	}
	payload, err := selectReleasePayload(body, normChannel)
	if err != nil {
		return UpdateInfo{}, err
	}
	latest := strings.TrimSpace(payload.TagName)
	if latest == "" {
		return UpdateInfo{}, errors.New("release response missing tag_name")
	}
	cmp, err := compareVersions(cur, latest)
	if err != nil {
		return UpdateInfo{}, err
	}
	return UpdateInfo{
		Current:     cur,
		Latest:      latest,
		HasUpdate:   cmp < 0,
		URL:         sanitizeReleaseURL(payload.HTMLURL),
		Notes:       strings.TrimSpace(payload.Body),
		PublishedAt: strings.TrimSpace(payload.PublishedAt),
		Channel:     normChannel,
		Assets:      matchReleaseAssets(payload.Assets),
	}, nil
}

func calcProgressPercent(downloaded, total int64) float64 {
	if total <= 0 {
		return 0
	}
	pct := float64(downloaded) * 100 / float64(total)
	if pct < 0 {
		return 0
	}
	if pct > 100 {
		return 100
	}
	return math.Round(pct*10) / 10
}
