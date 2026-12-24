package main

import "testing"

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
