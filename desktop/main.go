package main

import (
	"context"
	_ "embed"
	"errors"
	"fmt"
	"log"
	"path/filepath"
	"runtime"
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

func run() error {
	if !mygo.App.RequestSingleInstanceLock() {
		return nil
	}
	svc := &desktopService{}
	mobile := newMobileBridge(nil)
	mygo.BindAs("Desktop", svc)
	mygo.BindAs("Mobile", mobile)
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
	offLifecycle := registerLifecycleHooks(nil)
	defer offLifecycle()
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
