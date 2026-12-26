package buildinfo

import (
	"fmt"
	"strings"
)

const defaultVersion = "2.2.0"

// These variables are populated at build time via -ldflags -X.
var (
	Version   = defaultVersion
	Commit    = "dev"
	BuildTime = ""
)

// Info describes build metadata for the current binary.
type Info struct {
	Version   string `json:"version"`
	Commit    string `json:"commit"`
	BuildTime string `json:"build_time,omitempty"`
}

// Current returns normalized build metadata.
func Current() Info {
	v := strings.TrimSpace(Version)
	if v == "" {
		v = defaultVersion
	}
	c := strings.TrimSpace(Commit)
	if c == "" {
		c = "dev"
	}
	return Info{
		Version:   v,
		Commit:    c,
		BuildTime: strings.TrimSpace(BuildTime),
	}
}

// FormatVersion formats a human-readable version line including database schema version.
func FormatVersion(binaryName string, schemaVersion int) string {
	info := Current()
	name := strings.TrimSpace(binaryName)
	if name == "" {
		name = "sky-ledger"
	}
	if info.BuildTime != "" {
		return fmt.Sprintf("%s %s (schema v%d, commit %s, built %s)", name, info.Version, schemaVersion, info.Commit, info.BuildTime)
	}
	return fmt.Sprintf("%s %s (schema v%d, commit %s)", name, info.Version, schemaVersion, info.Commit)
}
