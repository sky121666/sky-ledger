package identity

import (
	"errors"
	"net/url"
	"strconv"
	"strings"
)

// ReleaseAsset describes a matched downloadable binary attached to a GitHub release.
type ReleaseAsset struct {
	Name   string `json:"name"`
	URL    string `json:"url"`
	Size   int64  `json:"size"`
	SHA256 string `json:"sha256,omitempty"`
}

// ReleaseAssets groups platform-specific installers matched from a GitHub release.
type ReleaseAssets struct {
	AndroidAPK *ReleaseAsset `json:"android_apk,omitempty"`
	IOSIPA     *ReleaseAsset `json:"ios_ipa,omitempty"`
	MacOSDMG   *ReleaseAsset `json:"macos_dmg,omitempty"`
	WindowsEXE *ReleaseAsset `json:"windows_exe,omitempty"`
}

type githubAsset struct {
	Name               string `json:"name"`
	BrowserDownloadURL string `json:"browser_download_url"`
	Size               int64  `json:"size"`
	Digest             string `json:"digest"`
}

type githubRelease struct {
	TagName     string        `json:"tag_name"`
	HTMLURL     string        `json:"html_url"`
	Body        string        `json:"body"`
	PublishedAt string        `json:"published_at"`
	Draft       bool          `json:"draft"`
	Prerelease  bool          `json:"prerelease"`
	Assets      []githubAsset `json:"assets"`
}

func matchReleaseAssets(raw []githubAsset, mirrorURL string) *ReleaseAssets {
	var out ReleaseAssets
	var fallbackAPK, fallbackEXE *ReleaseAsset

	for _, item := range raw {
		name := strings.TrimSpace(item.Name)
		dlURL := sanitizeDownloadURL(item.BrowserDownloadURL)
		if name == "" || dlURL == "" {
			continue
		}
		lower := strings.ToLower(name)
		asset := &ReleaseAsset{
			Name:   name,
			URL:    applyMirrorURL(dlURL, mirrorURL),
			Size:   item.Size,
			SHA256: extractSHA256(item.Digest),
		}

		switch {
		case strings.HasSuffix(lower, "-arm64.apk"):
			if out.AndroidAPK == nil {
				out.AndroidAPK = asset
			}
		case strings.HasSuffix(lower, ".apk"):
			if fallbackAPK == nil {
				fallbackAPK = asset
			}
		case strings.HasSuffix(lower, ".ipa"):
			if out.IOSIPA == nil {
				out.IOSIPA = asset
			}
		case strings.HasSuffix(lower, ".dmg"):
			if out.MacOSDMG == nil {
				out.MacOSDMG = asset
			}
		case strings.HasSuffix(lower, "setup.exe"):
			if out.WindowsEXE == nil {
				out.WindowsEXE = asset
			}
		case strings.HasSuffix(lower, ".exe"):
			if fallbackEXE == nil {
				fallbackEXE = asset
			}
		}
	}

	if out.AndroidAPK == nil {
		out.AndroidAPK = fallbackAPK
	}
	if out.WindowsEXE == nil {
		out.WindowsEXE = fallbackEXE
	}
	if out.AndroidAPK == nil && out.IOSIPA == nil && out.MacOSDMG == nil && out.WindowsEXE == nil {
		return nil
	}
	return &out
}

func sanitizeDownloadURL(raw string) string {
	s := strings.TrimSpace(raw)
	u, err := url.Parse(s)
	if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Host == "" {
		return ""
	}
	return u.String()
}

func extractSHA256(digest string) string {
	s := strings.TrimSpace(digest)
	if len(s) < len("sha256:") || !strings.EqualFold(s[:len("sha256:")], "sha256:") {
		return ""
	}
	return strings.TrimSpace(s[len("sha256:"):])
}

func normalizeMirrorURL(raw string) string {
	s := strings.TrimSpace(raw)
	if s == "" {
		return ""
	}
	u, err := url.Parse(s)
	if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Host == "" {
		return ""
	}
	return strings.TrimRight(u.String(), "/")
}

func isGitHubHost(host string) bool {
	h := strings.ToLower(strings.TrimSpace(host))
	return h == "github.com" ||
		strings.HasSuffix(h, ".github.com") ||
		h == "githubusercontent.com" ||
		strings.HasSuffix(h, ".githubusercontent.com")
}

func applyMirrorURL(rawURL, mirrorURL string) string {
	if mirrorURL == "" {
		return rawURL
	}
	if strings.HasPrefix(rawURL, mirrorURL+"/") {
		return rawURL
	}
	u, err := url.Parse(rawURL)
	if err != nil || !isGitHubHost(u.Hostname()) {
		return rawURL
	}
	return mirrorURL + "/" + rawURL
}

func selectHighestRelease(releases []githubRelease) (githubRelease, bool) {
	var best githubRelease
	var bestTag string
	found := false

	for _, rel := range releases {
		if rel.Draft {
			continue
		}
		tag := normalizeVersionTag(rel.TagName)
		if tag == "" {
			continue
		}
		if _, err := parseSemver(tag); err != nil {
			continue
		}
		if !found {
			best = rel
			bestTag = tag
			found = true
			continue
		}
		cmp, err := compareSemver(tag, bestTag)
		if err == nil && cmp > 0 {
			best = rel
			bestTag = tag
		}
	}
	return best, found
}

func cloneReleaseAsset(src *ReleaseAsset) *ReleaseAsset {
	if src == nil {
		return nil
	}
	cp := *src
	return &cp
}

func cloneUpdateStatus(src UpdateStatus) UpdateStatus {
	out := src
	if src.Assets != nil {
		out.Assets = &ReleaseAssets{
			AndroidAPK: cloneReleaseAsset(src.Assets.AndroidAPK),
			IOSIPA:     cloneReleaseAsset(src.Assets.IOSIPA),
			MacOSDMG:   cloneReleaseAsset(src.Assets.MacOSDMG),
			WindowsEXE: cloneReleaseAsset(src.Assets.WindowsEXE),
		}
	}
	return out
}

type semver struct {
	major, minor, patch uint64
	pre                 []string
}

func parseSemver(raw string) (semver, error) {
	s := normalizeVersionTag(raw)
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
