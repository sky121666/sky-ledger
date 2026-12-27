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
	mu               sync.Mutex
	win              *mygo.Window
	dataDir          string
	tray             *mygo.Tray
	summary          *mygo.MenuItem
	updateItem       *mygo.MenuItem
	updateEndpoint   string
	updateChannel    string
	httpClient       *http.Client
	updater          updateRunner
	emitProgress     func(UpdateProgress)
	rolledBackOnce   sync.Once
	rolledBack       string
	checkingUpdate   atomic.Bool
	installingUpdate atomic.Bool
}

func (s *desktopService) updaterBackend() updateRunner {
	s.mu.Lock()
	u := s.updater
	s.mu.Unlock()
	if u != nil {
		return u
	}
	return mygoUpdaterRunner{}
}

func (s *desktopService) publishUpdateProgress(p UpdateProgress) {
	s.mu.Lock()
	fn := s.emitProgress
	s.mu.Unlock()
	if fn != nil {
		fn(p)
		return
	}
	broadcastUpdateProgress(p)
}

func (s *desktopService) rolledBackVersion() string {
	s.rolledBackOnce.Do(func() {
		s.rolledBack = s.updaterBackend().RolledBack()
	})
	return s.rolledBack
}

// SetUpdateChannel switches between "stable" and "beta" update channels.
func (s *desktopService) SetUpdateChannel(channel string) string {
	norm := normalizeUpdateChannel(channel)
	s.mu.Lock()
	s.updateChannel = norm
	s.mu.Unlock()
	s.updaterBackend().SetPrereleases(norm == updateChannelBeta)
	return norm
}

// CheckUpdate queries GitHub Releases for a newer version of sky账本.
func (s *desktopService) CheckUpdate() (UpdateInfo, error) {
	s.mu.Lock()
	endpoint := s.updateEndpoint
	client := s.httpClient
	channel := normalizeUpdateChannel(s.updateChannel)
	s.mu.Unlock()
	info, err := checkUpdateForChannel(context.Background(), endpoint, currentVersion, channel, client)
	if err != nil {
		return UpdateInfo{}, err
	}
	info.Channel = channel
	info.CanAutoUpdate = s.updaterBackend().Enabled()
	info.RolledBack = s.rolledBackVersion()
	return info, nil
}

// InstallUpdate installs a signed update via mygo.Updater when enabled,
// broadcasting progress on "ledger:update-progress" and relaunching on success.
// For unsigned/local dev builds it returns { status: "manual", url }.
func (s *desktopService) InstallUpdate() (InstallUpdateResult, error) {
	if !s.installingUpdate.CompareAndSwap(false, true) {
		return InstallUpdateResult{}, errors.New("update installation already in progress")
	}
	defer s.installingUpdate.Store(false)

	runner := s.updaterBackend()
	if !runner.Enabled() {
		releaseURL := defaultReleasePageURL
		if info, err := s.CheckUpdate(); err == nil && info.URL != "" {
			releaseURL = info.URL
		}
		return InstallUpdateResult{
			Status: "manual",
			URL:    releaseURL,
		}, nil
	}

	ctx := context.Background()
	s.publishUpdateProgress(UpdateProgress{Stage: "checking", Percent: 0})
	up, err := runner.Check(ctx)
	if err != nil {
		s.publishUpdateProgress(UpdateProgress{Stage: "error", Error: err.Error()})
		return InstallUpdateResult{}, err
	}
	if up == nil {
		s.publishUpdateProgress(UpdateProgress{Stage: "up_to_date", Percent: 100})
		return InstallUpdateResult{Status: "up_to_date"}, nil
	}

	s.publishUpdateProgress(UpdateProgress{Stage: "downloading", Percent: 0})
	var lastPct float64 = -1
	err = up.Install(ctx, func(downloaded, total int64) {
		pct := calcProgressPercent(downloaded, total)
		if total > 0 && downloaded < total && lastPct >= 0 && pct-lastPct < 1 {
			return
		}
		lastPct = pct
		s.publishUpdateProgress(UpdateProgress{
			Stage:      "downloading",
			Percent:    pct,
			Downloaded: downloaded,
			Total:      total,
		})
	})
	if err != nil {
		s.publishUpdateProgress(UpdateProgress{Stage: "error", Error: err.Error()})
		return InstallUpdateResult{}, err
	}

	s.publishUpdateProgress(UpdateProgress{Stage: "relaunching", Percent: 100})
	runner.Relaunch()
	return InstallUpdateResult{
		Status:  "relaunching",
		Version: up.Version(),
	}, nil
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
	primaryLabel := "前往下载"
	if info.CanAutoUpdate {
		primaryLabel = "立即更新"
	}
	res, dlgErr := mygo.Dialog.Message(mygo.MessageOptions{
		Parent:        win,
		Type:          mygo.MessageInfo,
		Title:         "发现新版本",
		Message:       fmt.Sprintf("sky账本 %s 已发布（当前版本 %s）", info.Latest, info.Current),
		Detail:        formatReleaseNotes(info.Notes),
		Buttons:       []string{primaryLabel, "稍后再说"},
		DefaultButton: 0,
		CancelButton:  1,
	})
	if dlgErr != nil {
		log.Print("update dialog: ", dlgErr)
		return
	}
	if res.Button == 0 {
		if info.CanAutoUpdate {
			go func() {
				if _, instErr := s.InstallUpdate(); instErr != nil {
					log.Print("install update: ", instErr)
				}
			}()
			return
		}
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
