package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

var currentVersion = "2.2.0"

const (
	defaultReleaseAPIURL  = "https://api.github.com/repos/sky121666/sky-ledger/releases/latest"
	defaultReleasePageURL = "https://github.com/sky121666/sky-ledger/releases/latest"
	updateCheckTimeout    = 5 * time.Second
	maxReleaseBodyBytes   = 1 << 20
	maxReleaseNotesRunes  = 500
)

// UpdateInfo describes the latest release check result exposed to the frontend.
type UpdateInfo struct {
	Current   string `json:"current"`
	Latest    string `json:"latest"`
	HasUpdate bool   `json:"has_update"`
	URL       string `json:"url"`
	Notes     string `json:"notes"`
}

type semver struct {
	major      uint64
	minor      uint64
	patch      uint64
	prerelease []string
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

func formatReleaseNotes(notes string) string {
	trimmed := strings.TrimSpace(notes)
	if utf8.RuneCountInString(trimmed) <= maxReleaseNotesRunes {
		return trimmed
	}
	runes := []rune(trimmed)
	return string(runes[:maxReleaseNotesRunes]) + "…"
}

func resolveReleaseAPIURL(endpoint string) string {
	if trimmed := strings.TrimSpace(endpoint); trimmed != "" {
		return trimmed
	}
	if envURL := strings.TrimSpace(os.Getenv("LEDGER_RELEASE_API_URL")); envURL != "" {
		return envURL
	}
	return defaultReleaseAPIURL
}

func checkUpdate(ctx context.Context, endpoint, current string, client *http.Client) (UpdateInfo, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	ctx, cancel := context.WithTimeout(ctx, updateCheckTimeout)
	defer cancel()
	if client == nil {
		client = &http.Client{Timeout: updateCheckTimeout}
	}
	endpoint = resolveReleaseAPIURL(endpoint)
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
	var payload struct {
		TagName string `json:"tag_name"`
		HTMLURL string `json:"html_url"`
		Body    string `json:"body"`
	}
	if err := json.Unmarshal(body, &payload); err != nil {
		return UpdateInfo{}, fmt.Errorf("parse latest release json: %w", err)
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
		Current:   cur,
		Latest:    latest,
		HasUpdate: cmp < 0,
		URL:       sanitizeReleaseURL(payload.HTMLURL),
		Notes:     strings.TrimSpace(payload.Body),
	}, nil
}
