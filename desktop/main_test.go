package main

import (
	"bytes"
	"image/color"
	"image/png"
	"testing"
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
}
