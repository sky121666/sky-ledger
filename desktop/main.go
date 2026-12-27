package main

import (
	"context"
	_ "embed"
	"errors"
	"io/fs"
	"log"
	"path/filepath"
	"runtime"
	"sync"
	"sync/atomic"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/protocol"
	"sky-ledger/serverapp"
)

//go:embed resources/tray-template.png
var trayIcon []byte

var quickAddEvent = mygo.NewEvent[string]("ledger:quick-add")

var pageSession *mygo.Session
var frontendFS fs.FS
var readyHook func(svc *desktopService, win *mygo.Window, rt *serverapp.LocalRuntime, show func(), open func(string))

func run() error {
	if !mygo.App.RequestSingleInstanceLock() {
		return nil
	}
	svc := &desktopService{}
	mobile := newMobileBridge(nil)
	mygo.BindAs("Desktop", svc)
	mygo.BindAs("Mobile", mobile)
	lifecycle := newLifecycleController(nil)
	var win *mygo.Window
	var quitting atomic.Bool
	var rtMu sync.Mutex
	var localRT *serverapp.LocalRuntime
	shutdown := func() {
		if quitting.Swap(true) {
			return
		}
		lifecycle.Detach()
		rtMu.Lock()
		rt := localRT
		localRT = nil
		rtMu.Unlock()
		if rt == nil {
			return
		}
		ctx, cancel := context.WithTimeout(context.Background(), lifecycleTimeout)
		defer cancel()
		if err := rt.Close(ctx); err != nil {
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
	offLifecycle := registerLifecycleHooks(lifecycle)
	defer offLifecycle()
	var startupErr error
	mygo.App.WhenReady(func() {
		var base string
		base, startupErr = resolveDataDir()
		var rt *serverapp.LocalRuntime
		if startupErr == nil {
			rt, startupErr = serverapp.OpenLocal(serverapp.LocalOptions{
				DataDir:        filepath.Join(base, "local-ledger"),
				SharedGroupDir: resolveSharedGroupDir(mobile),
				Origins:        []string{"mygo://localhost", "https://mygo.localhost", "http://mygo.localhost", "ledger://localhost", "https://ledger.localhost"},
				DeviceName:     resolveDeviceName(),
				Platform:       runtime.GOOS,
				OnEvent:        lifecycle.ForwardLocalEvent,
				OnWidgetSync: func(jsonBytes []byte) {
					handleWidgetSync(svc, mobile, jsonBytes)
				},
			})
		}
		if startupErr == nil {
			rtMu.Lock()
			localRT = rt
			rtMu.Unlock()
			lifecycle.Attach(rt)
			fsys := frontendFS
			if fsys == nil {
				fsys = embeddedFrontendFS()
			}
			if fsys == nil {
				fsys = resolveFrontendFS()
			}
			startupErr = protocol.Handle("mygo", newSameOriginMux(rt.Handler(), fsys))
		}
		if startupErr != nil {
			log.Printf("startup failed: %v", startupErr)
			shutdown()
			mygo.App.Quit()
			return
		}
		appearance := loadAppearance(base)
		mygo.Theme.SetSource(mygo.ThemeSource(appearance.Mode))
		opts := mygo.WindowOptions{
			Title: "sky账本", URL: "/", Width: 1180, Height: 800, MinWidth: 360, MinHeight: 520,
			StateKey: "main", BackgroundColor: appearance.background(), AutoHideMenuBar: true,
			Page: mygo.PageOptions{PreloadScript: `window.__SKY_LOCAL_API__="";`},
		}
		opts.Page.Session = pageSession
		if runtime.GOOS == "darwin" {
			opts.TitleBarStyle = mygo.TitleBarHiddenInset
		}
		win = mygo.NewWindow(opts)
		win.Show()
		svc.mu.Lock()
		svc.win, svc.dataDir = win, base
		svc.mu.Unlock()
		win.Page().OnDidFinishLoad(func() {
			openMu.Lock()
			firstLoad := !loaded
			loaded = true
			mode := pending
			pending = ""
			openMu.Unlock()
			if firstLoad {
				mygo.Updater.ConfirmStart()
			}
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
		if runtime.GOOS != "ios" && runtime.GOOS != "android" {
			svc.setupTray(show, quick, aiQuick)
			if err := mygo.GlobalShortcut.Register("CmdOrCtrl+Shift+L", quick); err != nil {
				log.Print("shortcut: ", err)
			}
		}
		if readyHook != nil {
			go readyHook(svc, win, rt, show, open)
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
