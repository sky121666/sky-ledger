package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net/http"
	"runtime"
	"sync"
	"sync/atomic"

	"github.com/egoist/mygo"
)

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
