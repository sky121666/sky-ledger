package buildinfo

import (
	"strings"
	"testing"
)

func TestCurrentDefaults(t *testing.T) {
	info := Current()
	if info.Version != "2.4.1" {
		t.Fatalf("default Version = %q, want 2.4.1", info.Version)
	}
	if info.Commit != "dev" {
		t.Fatalf("default Commit = %q, want dev", info.Commit)
	}
	if info.BuildTime != "" {
		t.Fatalf("default BuildTime = %q, want empty", info.BuildTime)
	}
}

func TestCurrentFallbackAndOverride(t *testing.T) {
	origV, origC, origB := Version, Commit, BuildTime
	t.Cleanup(func() {
		Version, Commit, BuildTime = origV, origC, origB
	})

	Version, Commit, BuildTime = "  ", "", " 2026-12-27T00:00:00Z "
	info := Current()
	if info.Version != "2.4.1" || info.Commit != "dev" || info.BuildTime != "2026-12-27T00:00:00Z" {
		t.Fatalf("unexpected fallback info: %+v", info)
	}

	Version, Commit, BuildTime = "2.3.0", "abc1234", "2026-12-27T02:00:00Z"
	line := FormatVersion("sky-ledger", 11)
	for _, want := range []string{"sky-ledger 2.3.0", "schema v11", "commit abc1234", "built 2026-12-27T02:00:00Z"} {
		if !strings.Contains(line, want) {
			t.Fatalf("FormatVersion() = %q, missing %q", line, want)
		}
	}
}
