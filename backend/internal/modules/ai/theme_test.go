package ai

import (
	"testing"

	"sky-ledger/internal/platform/db"
)

func TestBuildLocalThemeKeywordsAndDeterminism(t *testing.T) {
	matcha := buildLocalTheme("京都抹茶书房")
	if matcha.Source != "local" || matcha.Theme.ID != "ai" || matcha.Theme.Name == "" {
		t.Fatalf("unexpected matcha response: %+v", matcha)
	}
	if _, ok := normalizeHex6(matcha.Theme.SurfaceTint); !ok {
		t.Fatalf("invalid surface_tint: %q", matcha.Theme.SurfaceTint)
	}
	if _, ok := normalizeHex6(matcha.Theme.Accent); !ok {
		t.Fatalf("invalid accent: %q", matcha.Theme.Accent)
	}

	custom1 := buildLocalTheme("火星赤岩天文台")
	custom2 := buildLocalTheme("火星赤岩天文台")
	if custom1.Theme != custom2.Theme {
		t.Fatalf("expected deterministic fallback palette: %+v vs %+v", custom1.Theme, custom2.Theme)
	}
	for _, hex := range []string{
		custom1.Theme.SurfaceTint, custom1.Theme.Accent, custom1.Theme.Income,
		custom1.Theme.Expense, custom1.Theme.Warn, custom1.Theme.Chart,
	} {
		if _, ok := normalizeHex6(hex); !ok {
			t.Fatalf("invalid generated hex: %q", hex)
		}
	}
}

func TestParseAIThemeValidation(t *testing.T) {
	raw := "```json\n{\"name\":\"霜雾蓝灰\",\"rationale\":\"低饱和冷静金融风\",\"surface_tint\":\"#94A3B8\",\"accent\":\"#2563EB\",\"income\":\"#0F8A6C\",\"expense\":\"#D9465F\",\"warn\":\"#D97706\",\"chart\":\"#3B5998\"}\n```"
	res, ok := parseAITheme(raw, "冷静蓝")
	if !ok {
		t.Fatal("expected valid AI theme JSON to parse")
	}
	if res.Source != "ai" || res.Theme.Accent != "#2563eb" || res.Theme.SurfaceTint != "#94a3b8" {
		t.Fatalf("unexpected parsed theme: %+v", res)
	}

	if _, ok := parseAITheme(`{"name":"bad","surface_tint":"not-hex"}`, "bad"); ok {
		t.Fatal("expected invalid hex to be rejected")
	}
}

func TestIsAIEnabledDisabledBlocksTheme(t *testing.T) {
	d, err := db.Open(t.TempDir() + "/theme.db")
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	defer d.Close()
	if _, err := d.RW.Exec(`insert into preferences(id,body) values(1,'{"ai_enabled":false}') on conflict(id) do update set body=excluded.body`); err != nil {
		t.Fatalf("insert prefs: %v", err)
	}
	enabled, err := isAIEnabled(d.RO)
	if err != nil {
		t.Fatalf("isAIEnabled: %v", err)
	}
	if enabled {
		t.Fatal("expected ai_enabled=false")
	}
}
