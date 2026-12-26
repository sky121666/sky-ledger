package main

import (
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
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

type desktopService struct {
	mu             sync.Mutex
	win            *mygo.Window
	dataDir        string
	tray           *mygo.Tray
	summary        *mygo.MenuItem
	updateItem     *mygo.MenuItem
	updateEndpoint string
	httpClient     *http.Client
	checkingUpdate atomic.Bool
}

// CheckUpdate queries GitHub Releases for a newer version of sky账本.
func (s *desktopService) CheckUpdate() (UpdateInfo, error) {
	s.mu.Lock()
	endpoint := s.updateEndpoint
	client := s.httpClient
	s.mu.Unlock()
	return checkUpdate(context.Background(), endpoint, currentVersion, client)
}

func (s *desktopService) setUpdateMenuState(label string, enabled bool) {
	mygo.RunOnMain(func() {
		if s.updateItem != nil {
			s.updateItem.SetLabel(label)
			s.updateItem.SetEnabled(enabled)
		}
	})
}

func (s *desktopService) promptUpdateCheck() {
	if !s.checkingUpdate.CompareAndSwap(false, true) {
		return
	}
	defer s.checkingUpdate.Store(false)
	s.setUpdateMenuState("正在检查更新…", false)
	info, err := s.CheckUpdate()
	s.mu.Lock()
	win := s.win
	s.mu.Unlock()
	if err != nil {
		s.setUpdateMenuState("检查更新", true)
		log.Print("check update: ", err)
		if _, dlgErr := mygo.Dialog.Message(mygo.MessageOptions{
			Parent:  win,
			Type:    mygo.MessageError,
			Title:   "检查更新",
			Message: "检查更新失败",
			Detail:  err.Error(),
			Buttons: []string{"好"},
		}); dlgErr != nil {
			log.Print("update dialog: ", dlgErr)
		}
		return
	}
	if !info.HasUpdate {
		s.setUpdateMenuState("检查更新", true)
		if _, dlgErr := mygo.Dialog.Message(mygo.MessageOptions{
			Parent:  win,
			Type:    mygo.MessageInfo,
			Title:   "检查更新",
			Message: fmt.Sprintf("当前已是最新版本（%s）", info.Current),
			Buttons: []string{"好"},
		}); dlgErr != nil {
			log.Print("update dialog: ", dlgErr)
		}
		return
	}
	s.setUpdateMenuState(fmt.Sprintf("发现新版本 %s", info.Latest), true)
	res, dlgErr := mygo.Dialog.Message(mygo.MessageOptions{
		Parent:        win,
		Type:          mygo.MessageInfo,
		Title:         "发现新版本",
		Message:       fmt.Sprintf("sky账本 %s 已发布（当前版本 %s）", info.Latest, info.Current),
		Detail:        formatReleaseNotes(info.Notes),
		Buttons:       []string{"前往下载", "稍后再说"},
		DefaultButton: 0,
		CancelButton:  1,
	})
	if dlgErr != nil {
		log.Print("update dialog: ", dlgErr)
		return
	}
	if res.Button == 0 {
		if openErr := mygo.Shell.OpenExternal(info.URL); openErr != nil {
			log.Print("open release url: ", openErr)
		}
	}
}

func (s *desktopService) window() *mygo.Window {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.win
}

func (s *desktopService) SetAppearance(mode string, dark bool, theme string) error {
	state, src, err := normalizeAppearance(mode, dark, theme)
	if err != nil {
		return err
	}
	s.mu.Lock()
	dataDir := s.dataDir
	win := s.win
	s.mu.Unlock()

	if dataDir != "" {
		err = saveAppearance(dataDir, state)
	}
	var bgErr error
	mygo.RunOnMain(func() {
		mygo.Theme.SetSource(src)
		if win != nil {
			bgErr = win.SetBackgroundColor(state.background())
		}
	})
	return errors.Join(err, bgErr)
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

func parseQuickDeepLinkFromArgs(args []string) string {
	for _, arg := range args {
		if mode := parseQuickDeepLink(strings.TrimSpace(arg)); mode != "" {
			return mode
		}
	}
	return ""
}

func (s *desktopService) setupTray(show, quick, aiQuick func()) {
	s.summary = &mygo.MenuItem{Label: "今日支出 —", Disabled: true}
	s.updateItem = &mygo.MenuItem{Label: "检查更新", Click: func(*mygo.MenuItem, *mygo.Window) { go s.promptUpdateCheck() }}
	menu := mygo.NewMenu([]*mygo.MenuItem{
		{Label: "打开 sky账本", Click: func(*mygo.MenuItem, *mygo.Window) { show() }},
		{Label: "极速记一笔", Click: func(*mygo.MenuItem, *mygo.Window) { quick() }},
		{Label: "AI 记一笔", Click: func(*mygo.MenuItem, *mygo.Window) { aiQuick() }},
		s.summary, mygo.Separator(),
		s.updateItem,
		mygo.Separator(),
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
		w := svc.window()
		if w == nil {
			return
		}
		if w.IsMinimized() {
			w.Restore()
		}
		w.Show()
		w.Focus()
	}
	var openMu sync.Mutex
	var pending string
	var loaded bool
	open := func(mode string) {
		show()
		openMu.Lock()
		if !loaded {
			pending = mode
			openMu.Unlock()
			return
		}
		openMu.Unlock()
		if w := svc.window(); w != nil {
			if err := quickAddEvent.Emit(w, mode); err != nil {
				log.Print(err)
			}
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
	mygo.App.OnSecondInstance(func(args []string, _ string) {
		if mode := parseQuickDeepLinkFromArgs(args); mode != "" {
			open(mode)
			return
		}
		show()
	})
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
			openMu.Lock()
			loaded = true
			mode := pending
			pending = ""
			openMu.Unlock()
			if mode != "" {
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
		aiQuick := func() { open("ai") }
		svc.setupTray(show, quick, aiQuick)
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
