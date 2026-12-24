package main

import (
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/egoist/mygo"
	"sky-ledger/serverapp"
)

//go:embed resources/tray-template.png
var trayIcon []byte

var quickAddEvent = mygo.NewEvent[string]("ledger:quick-add")

var pageSession *mygo.Session
var readyHook func(svc *desktopService, win *mygo.Window, srv *serverapp.LocalServer, show func(), open func(string))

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
	light, dark := "#f7f7f5", "#0e0f12"
	if a.Theme == "zinc" {
		light, dark = "#f5f6f8", "#0d0f13"
	}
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

type desktopService struct {
	mu      sync.Mutex
	win     *mygo.Window
	dataDir string
	tray    *mygo.Tray
	summary *mygo.MenuItem
}

func (s *desktopService) SetAppearance(mode string, dark bool, theme string) error {
	state, src, err := normalizeAppearance(mode, dark, theme)
	if err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	mygo.Theme.SetSource(src)
	if s.dataDir != "" {
		err = saveAppearance(s.dataDir, state)
	}
	if s.win != nil {
		mygo.RunOnMain(func() {
			err = errors.Join(err, s.win.SetBackgroundColor(state.background()))
		})
	}
	return err
}

func (s *desktopService) summaryText() (text string) {
	mygo.RunOnMain(func() {
		if s.summary != nil {
			text = s.summary.Label
		}
	})
	return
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

func (s *desktopService) SyncWidgetBundle(raw string) error {
	text, title, err := formatTodaySpend(raw)
	if err != nil {
		return err
	}
	mygo.RunOnMain(func() {
		if s.tray == nil {
			return
		}
		s.summary.SetLabel(text)
		s.tray.SetToolTip(text)
		if runtime.GOOS == "darwin" {
			s.tray.SetTitle(title)
		}
	})
	return nil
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

func (s *desktopService) setupTray(show, quick func()) {
	s.summary = &mygo.MenuItem{Label: "今日支出 —", Disabled: true}
	menu := mygo.NewMenu([]*mygo.MenuItem{
		{Label: "打开 sky账本", Click: func(*mygo.MenuItem, *mygo.Window) { show() }},
		{Label: "极速记一笔", Click: func(*mygo.MenuItem, *mygo.Window) { quick() }},
		s.summary, mygo.Separator(),
		{Label: "退出", Click: func(*mygo.MenuItem, *mygo.Window) { mygo.App.Quit() }},
	})
	opts := mygo.TrayOptions{ID: "sky-ledger-tray", Icon: trayIcon, IconIsTemplate: true, ToolTip: "sky账本 · 今日支出 —"}
	// A permanent NSStatusItem menu consumes left clicks on macOS.
	if runtime.GOOS != "darwin" {
		opts.Menu = menu
	}
	tray, err := mygo.NewTray(opts)
	if err != nil {
		log.Print("tray: ", err)
		return
	}
	s.tray = tray
	tray.OnClick(show)
	if runtime.GOOS == "darwin" {
		tray.OnRightClick(func() {
			tray.SetMenu(menu)
			defer tray.SetMenu(nil)
			tray.PopUpMenu()
		})
	}
}

func run() error {
	if !mygo.App.RequestSingleInstanceLock() {
		return nil
	}
	svc := &desktopService{}
	mygo.BindAs("Desktop", svc)
	var win *mygo.Window
	var quitting atomic.Bool
	var localSrv *serverapp.LocalServer
	shutdown := func() {
		if localSrv == nil || quitting.Swap(true) {
			return
		}
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if err := localSrv.Close(ctx); err != nil {
			log.Print("local shutdown: ", err)
		}
	}
	defer shutdown()
	mygo.App.OnBeforeQuit(func(*mygo.QuitEvent) { shutdown() })
	show := func() {
		if win == nil {
			return
		}
		if win.IsMinimized() {
			win.Restore()
		}
		win.Show()
		win.Focus()
	}
	var pending string
	var loaded bool
	open := func(mode string) {
		show()
		if !loaded {
			pending = mode
			return
		}
		if err := quickAddEvent.Emit(win, mode); err != nil {
			log.Print(err)
		}
	}
	mygo.App.OnOpenURL(func(raw string) {
		if mode := parseQuickDeepLink(raw); mode != "" {
			open(mode)
		}
	})
	mygo.App.OnActivate(func(visible bool) {
		if !visible {
			show()
		}
	})
	mygo.App.OnSecondInstance(func([]string, string) { show() })
	var startupErr error
	mygo.App.WhenReady(func() {
		var base string
		base, startupErr = resolveDataDir()
		if startupErr == nil {
			localSrv, startupErr = serverapp.StartLocal(filepath.Join(base, "local-ledger"))
		}
		if startupErr != nil {
			mygo.App.Quit()
			return
		}
		appearance := loadAppearance(base)
		mygo.Theme.SetSource(mygo.ThemeSource(appearance.Mode))
		opts := mygo.WindowOptions{
			Title: "sky账本", URL: "/", Width: 1180, Height: 800, MinWidth: 360, MinHeight: 520,
			StateKey: "main", BackgroundColor: appearance.background(), AutoHideMenuBar: true,
			Page: mygo.PageOptions{PreloadScript: fmt.Sprintf("window.__SKY_LOCAL_API__=%q;", localSrv.URL)},
		}
		opts.Page.Session = pageSession
		if runtime.GOOS == "darwin" {
			opts.TitleBarStyle = mygo.TitleBarHiddenInset
		}
		win = mygo.NewWindow(opts)
		svc.mu.Lock()
		svc.win, svc.dataDir = win, base
		svc.mu.Unlock()
		win.Page().OnDidFinishLoad(func() {
			loaded = true
			if pending != "" {
				mode := pending
				pending = ""
				open(mode)
			}
		})
		win.OnClose(func(e *mygo.CloseEvent) {
			if !quitting.Load() && svc.tray != nil {
				e.PreventDefault()
				win.Hide()
			}
		})
		quick := func() { open("quick") }
		svc.setupTray(show, quick)
		if err := mygo.GlobalShortcut.Register("CmdOrCtrl+Shift+L", quick); err != nil {
			log.Print("shortcut: ", err)
		}
		if readyHook != nil {
			go readyHook(svc, win, localSrv, show, open)
		}
	})
	err := mygo.App.Run()
	return errors.Join(startupErr, err)
}

func main() {
	if err := run(); err != nil {
		log.Fatal("sky账本: ", err)
	}
}
