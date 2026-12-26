package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strings"

	"github.com/egoist/mygo"
)

type appearanceState struct {
	Mode  string `json:"mode"`
	Dark  bool   `json:"dark"`
	Theme string `json:"theme"`
}

func normalizeAppearance(mode string, dark bool, theme string) (appearanceState, mygo.ThemeSource, error) {
	switch mode {
	case "", "system":
		mode = "system"
	case "light", "dark":
		dark = mode == "dark"
	default:
		return appearanceState{}, "", fmt.Errorf("invalid appearance mode %q", mode)
	}
	switch theme {
	case "":
		theme = "stone"
	case "stone", "zinc":
	default:
		return appearanceState{}, "", fmt.Errorf("invalid appearance theme %q", theme)
	}
	return appearanceState{Mode: mode, Dark: dark, Theme: theme}, mygo.ThemeSource(mode), nil
}

func (a appearanceState) background() string {
	const light, dark = "#f5f6f8", "#0c0f14"
	switch a.Mode {
	case "light":
		return light
	case "dark":
		return dark
	default:
		return fmt.Sprintf("light-dark(%s, %s)", light, dark)
	}
}

func appearanceBackground(mode string, dark bool, theme string) (string, error) {
	state, _, err := normalizeAppearance(mode, dark, theme)
	if err != nil {
		return "", err
	}
	return state.background(), nil
}

func loadAppearance(dir string) appearanceState {
	fallback := appearanceState{Mode: "system", Theme: "stone"}
	data, err := os.ReadFile(filepath.Join(dir, "appearance.json"))
	var state appearanceState
	if err != nil || json.Unmarshal(data, &state) != nil {
		return fallback
	}
	state, _, err = normalizeAppearance(state.Mode, state.Dark, state.Theme)
	if err != nil {
		return fallback
	}
	return state
}

func saveAppearance(dir string, state appearanceState) error {
	f, err := os.CreateTemp(dir, ".appearance-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	if err := errors.Join(json.NewEncoder(f).Encode(state), f.Close()); err != nil {
		return err
	}
	return os.Rename(f.Name(), filepath.Join(dir, "appearance.json"))
}

func formatTodaySpend(raw string) (menuText, macTitle string, err error) {
	const prefix = "sky账本 · 今日支出 "
	if strings.TrimSpace(raw) == "" {
		return prefix + "—", "", nil
	}
	var bundle struct {
		Cents *int64 `json:"today_expense_cents"`
	}
	if err = json.Unmarshal([]byte(raw), &bundle); err != nil {
		return "", "", err
	}
	if bundle.Cents == nil {
		return "", "", errors.New("missing today_expense_cents")
	}
	n, sign := uint64(*bundle.Cents), ""
	if *bundle.Cents < 0 {
		n, sign = -n, "-"
	}
	amount := fmt.Sprintf("%s¥%d.%02d", sign, n/100, n%100)
	return prefix + amount, amount, nil
}

func resolveDataDir() (string, error) {
	if dir, err := mygo.App.Path(mygo.PathUserData); err == nil && dir != "" {
		return dir, nil
	}
	root, err := os.UserConfigDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(root, "com.skyapp.skyledger"), nil
}

func parseQuickDeepLink(raw string) string {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "skyledger" || u.User != nil || (u.Path != "" && u.Path != "/") {
		return ""
	}
	switch strings.ToLower(u.Host) {
	case "quick-add":
		return "quick"
	case "ai-quick-entry":
		return "ai"
	}
	return ""
}

func parseQuickDeepLinkFromArgs(args []string) string {
	for _, arg := range args {
		if mode := parseQuickDeepLink(strings.TrimSpace(arg)); mode != "" {
			return mode
		}
	}
	return ""
}
