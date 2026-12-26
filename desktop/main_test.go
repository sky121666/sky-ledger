package main

import (
	"bytes"
	"image/color"
	"image/png"
	"os"
	"path/filepath"
	"runtime"
	"testing"

	"github.com/egoist/mygo"
)

func TestTrayTemplateIcon(t *testing.T) {
	img, err := png.Decode(bytes.NewReader(trayIcon))
	if err != nil {
		t.Fatal(err)
	}
	bounds := img.Bounds()
	if bounds.Dx() != 36 || bounds.Dy() != 36 {
		t.Fatalf("tray icon bounds %v, want 36×36", bounds)
	}
	var transparent, opaque bool
	for y := bounds.Min.Y; y < bounds.Max.Y; y++ {
		for x := bounds.Min.X; x < bounds.Max.X; x++ {
			c := color.NRGBAModel.Convert(img.At(x, y)).(color.NRGBA)
			if c.A == 0 {
				transparent = true
				continue
			}
			if c.R != 0 || c.G != 0 || c.B != 0 {
				t.Fatalf("tray icon pixel (%d, %d) = %v, want black", x, y, c)
			}
			if c.A == 255 {
				opaque = true
			}
		}
	}
	if !transparent || !opaque {
		t.Errorf("tray icon needs both transparent and opaque pixels, got transparent=%t opaque=%t", transparent, opaque)
	}
}

func TestFormatTodaySpend(t *testing.T) {
	for raw, want := range map[string]string{
		"":                             "",
		`{"today_expense_cents":0}`:    "¥0.00",
		`{"today_expense_cents":2301}`: "¥23.01",
		`{"today_expense_cents":-8}`:   "-¥0.08",
		`{"today_expense_cents":-9223372036854775808}`: "-¥92233720368547758.08",
	} {
		menu, title, err := formatTodaySpend(raw)
		label := want
		if label == "" {
			label = "—"
		}
		if err != nil || title != want || menu != "sky账本 · 今日支出 "+label {
			t.Errorf("%s: %q %q %v", raw, menu, title, err)
		}
	}
	for _, raw := range []string{"{", "{}", `{"today_expense_cents":null}`, `{"today_expense_cents":1.5}`} {
		if _, _, err := formatTodaySpend(raw); err == nil {
			t.Errorf("accepted %q", raw)
		}
	}
}

func TestParseQuickDeepLink(t *testing.T) {
	for raw, want := range map[string]string{
		"skyledger://quick-add":                "quick",
		"skyledger://ai-quick-entry":           "ai",
		"skyledger://quick-add/?source=widget": "quick",
		"https://quick-add":                    "",
		"skyledger://quick-add.invalid":        "",
		"skyledger://quick-add/other":          "",
		"skyledger://user@quick-add":           "",
		"%":                                    "",
	} {
		if got := parseQuickDeepLink(raw); got != want {
			t.Errorf("%q: got %q want %q", raw, got, want)
		}
	}
	for _, tc := range []struct {
		args []string
		want string
	}{
		{[]string{"sky-ledger.exe", "skyledger://quick-add"}, "quick"},
		{[]string{"sky-ledger", "--flag", " skyledger://ai-quick-entry "}, "ai"},
		{[]string{"sky-ledger", "https://example.com"}, ""},
		{nil, ""},
	} {
		if got := parseQuickDeepLinkFromArgs(tc.args); got != tc.want {
			t.Errorf("args %v: got %q want %q", tc.args, got, tc.want)
		}
	}
}

func TestAppearanceColor(t *testing.T) {
	for _, tc := range []struct {
		mode, theme, want string
		source            mygo.ThemeSource
	}{
		{"system", "stone", "light-dark(#f5f6f8, #0c0f14)", mygo.ThemeSystem},
		{"light", "stone", "#f5f6f8", mygo.ThemeLight},
		{"dark", "stone", "#0c0f14", mygo.ThemeDark},
		{"system", "zinc", "light-dark(#f5f6f8, #0c0f14)", mygo.ThemeSystem},
		{"light", "zinc", "#f5f6f8", mygo.ThemeLight},
		{"dark", "zinc", "#0c0f14", mygo.ThemeDark},
		{"", "", "light-dark(#f5f6f8, #0c0f14)", mygo.ThemeSystem},
	} {
		for _, dark := range []bool{false, true} {
			got, err := appearanceBackground(tc.mode, dark, tc.theme)
			if err != nil || got != tc.want {
				t.Errorf("%q/%q dark=%t: got %q, %v, want %q", tc.mode, tc.theme, dark, got, err, tc.want)
			}
			state, src, err := normalizeAppearance(tc.mode, dark, tc.theme)
			if err != nil || src != tc.source || state.Mode != string(src) || state.Theme == "" || (src == mygo.ThemeSystem && state.Dark != dark) {
				t.Errorf("normalize %q/%q dark=%t: %+v %q %v", tc.mode, tc.theme, dark, state, src, err)
			}
		}
	}
	for _, tc := range [][2]string{{"auto", "stone"}, {"light", "blue"}} {
		if _, err := appearanceBackground(tc[0], false, tc[1]); err == nil {
			t.Errorf("accepted %q", tc)
		}
	}
}

func TestAppearancePersistence(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "appearance.json")
	fallback := appearanceState{Mode: "system", Theme: "stone"}
	if got := loadAppearance(dir); got != fallback {
		t.Fatalf("missing file: %+v", got)
	}
	want := appearanceState{Mode: "dark", Dark: true, Theme: "zinc"}
	if err := saveAppearance(dir, want); err != nil {
		t.Fatal(err)
	}
	if got := loadAppearance(dir); got != want {
		t.Errorf("got %+v, want %+v", got, want)
	}
	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	if runtime.GOOS != "windows" {
		if perm := info.Mode().Perm(); perm != 0o600 {
			t.Errorf("appearance.json permissions %04o, want 0600", perm)
		}
	}
	for _, raw := range []string{`{"mode":`, `{"mode":"dark","theme":"invalid"}`} {
		if err := os.WriteFile(path, []byte(raw), 0o600); err != nil {
			t.Fatal(err)
		}
		if got := loadAppearance(dir); got != fallback {
			t.Errorf("invalid file %q: %+v", raw, got)
		}
	}
}
