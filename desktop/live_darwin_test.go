//go:build darwin

package main

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"image/png"
	"net/http"
	"os"
	"path/filepath"
	"syscall"
	"testing"
	"time"

	"github.com/egoist/mygo"
	"sky-ledger/serverapp"
)

func TestMain(m *testing.M) {
	if os.Getenv("SKY_DESKTOP_LIVE_QA") != "1" {
		os.Exit(m.Run())
	}
	if err := runLive(); err != nil {
		fmt.Fprintln(os.Stderr, "desktop live QA:", err)
		os.Exit(1)
	}
	os.Exit(0)
}

func runLive() error {
	tmp, err := os.MkdirTemp("", "sky-desktop-live-qa-*")
	if err != nil {
		return err
	}
	defer os.RemoveAll(tmp)
	mygo.App.SetPath(mygo.PathUserData, tmp)
	pageSession = mygo.NewEphemeralSession()
	dist, err := filepath.Abs("../client/dist")
	if err != nil {
		return err
	}
	if os.Getenv("MYGO_FRONTEND_DIST") == "" {
		if err := os.Setenv("MYGO_FRONTEND_DIST", dist); err != nil {
			return err
		}
	}
	if _, err := os.Stat(filepath.Join(os.Getenv("MYGO_FRONTEND_DIST"), "index.html")); err != nil {
		return err
	}
	shots := os.Getenv("SKY_DESKTOP_QA_SHOTS")
	if shots == "" {
		shots, err = os.MkdirTemp("", "sky-desktop-shots-*")
	} else {
		err = os.MkdirAll(shots, 0o755)
	}
	if err != nil {
		return err
	}
	fmt.Println("Screenshots:", shots)
	type result struct {
		health string
		err    error
	}
	done := make(chan result, 1)
	readyHook = func(svc *desktopService, win *mygo.Window, srv *serverapp.LocalServer, show func(), open func(string)) {
		r := result{health: srv.URL + "/api/v1/health"}
		defer func() {
			if failure := recover(); failure != nil {
				r.err = fmt.Errorf("%v", failure)
			}
			done <- r
			mygo.App.Quit()
		}()
		q := liveQA{win, shots}
		q.onboard(tmp)
		q.dashboard(svc, tmp)
		q.quickAdd(show, open, r.health)
		q.settings()
		q.wait("SQLite 加密状态", `has("SQLite","已加密","本机独立账本 · 离线可用")`)
		q.wait("设置卡片可见", `(() => {
			const cards = [...document.querySelectorAll('[data-slot="card"]')];
			return has("全端统一主题", "账号与安全", "服务器与加密状态") && cards.length >= 2 &&
				cards.every(c => parseFloat(getComputedStyle(c).opacity) >= 0.9);
		})()`)
		q.wait("设置抽屉已展开", `(() => {
			const drawer = el('[data-slot="drawer-content"]');
			return drawer && getComputedStyle(drawer).opacity === "1" &&
				drawer.getBoundingClientRect().width >= 300;
		})()`)
		q.shot("04-settings-dual-mode.png", checkSettingsPixels)
		if remote := os.Getenv("SKY_DESKTOP_REMOTE_URL"); remote != "" {
			q.switchServers(remote)
		} else {
			fmt.Println("SKIP 05/06: SKY_DESKTOP_REMOTE_URL is unset")
		}
	}

	// mygo locks the initial goroutine to Cocoa's main thread in init.
	err = run()
	select {
	case r := <-done:
		if probe := checkHealth(r.health); !errors.Is(probe, syscall.ECONNREFUSED) {
			err = errors.Join(err, fmt.Errorf("退出后未确认本机端口拒绝连接: %v", probe))
		}
		return errors.Join(err, r.err)
	default:
		return errors.Join(err, errors.New("窗口未完成测试，请检查单实例锁或启动错误"))
	}
}

func checkHealth(url string) error {
	client := http.Client{Timeout: 2 * time.Second, Transport: &http.Transport{DisableKeepAlives: true}}
	res, err := client.Get(url)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("health: %s", res.Status)
	}
	return nil
}

type liveQA struct {
	win   *mygo.Window
	shots string
}

const dom = `
const el = selector => document.querySelector(selector);
const has = (...words) => words.every(word => document.body.innerText.includes(word));
const dialog = el('[data-slot="dialog-content"], [data-slot="drawer-content"]');
const button = name => [...(dialog || document).querySelectorAll('button')].find(b =>
  b.getClientRects().length && !b.disabled && (b.textContent.trim() === name || b.getAttribute('aria-label') === name));
const fill = (selector, value) => {
  const input = el(selector);
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
  for (const type of ['input','change']) input.dispatchEvent(new Event(type, {bubbles:true}));
};
`

func poll(step string, check func() (bool, error)) {
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	for {
		ok, err := check()
		if ok {
			return
		}
		select {
		case <-ctx.Done():
			if err != nil {
				panic(fmt.Errorf("%s 超时: %w", step, err))
			}
			panic(step + " 超时，15 秒内未满足条件")
		case <-time.After(120 * time.Millisecond):
		}
	}
}

func (q liveQA) wait(step, expr string) {
	poll(step, func() (bool, error) {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		v, err := q.win.Page().EvalContext(ctx, dom+"return Boolean("+expr+");")
		return v == true, err
	})
}

func (q liveQA) act(js string) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if _, err := q.win.Page().EvalContext(ctx, dom+js+"; return true;"); err != nil {
		panic(err)
	}
}

func (q liveQA) click(name string) {
	target := fmt.Sprintf("button(%q)", name)
	q.wait("按钮 "+name, target)
	q.act(target + ".click()")
}

func (q liveQA) shot(name string, checks ...func([]byte)) {
	time.Sleep(450 * time.Millisecond)
	data, err := q.win.CapturePage()
	if err != nil {
		panic(err)
	}
	cfg, err := png.DecodeConfig(bytes.NewReader(data))
	if err != nil || len(data) <= 4096 || cfg.Width < 360 || cfg.Height < 400 {
		panic(fmt.Sprintf("%s 截图异常 %dx%d (%d bytes): %v", name, cfg.Width, cfg.Height, len(data), err))
	}
	if err := os.WriteFile(filepath.Join(q.shots, name), data, 0o600); err != nil {
		panic(err)
	}
	for _, check := range checks {
		check(data)
	}
	fmt.Println("PASS", name)
}

func checkSettingsPixels(data []byte) {
	img, err := png.Decode(bytes.NewReader(data))
	if err != nil {
		panic(err)
	}
	bounds := img.Bounds()
	count := 0
	for y := 150; y < bounds.Max.Y; y += 4 {
		for x := 260; x < bounds.Max.X; x += 4 {
			r, g, b, _ := img.At(x, y).RGBA()
			// Allow four levels per channel around the #f5f6f8 background.
			if r>>8 < 241 || r>>8 > 249 || g>>8 < 242 || g>>8 > 250 || b>>8 < 244 || b>>8 > 252 {
				count++
			}
		}
	}
	if count <= 100 {
		panic(fmt.Sprintf("设置页右侧非背景采样像素仅 %d 个，预期超过 100 个", count))
	}
}

func (q liveQA) auth(user string, create bool) {
	q.wait("登录表单", `el('input[name=username]') && el('input[name=password]')`)
	q.act(fmt.Sprintf(`fill('input[name=username]',%q); fill('input[name=password]',"Secret12345")`, user))
	if create {
		q.act(`fill('input[name=confirm_password]',"Secret12345")`)
		q.click("创建账本")
		return
	}
	q.click("登录")
	q.wait("登录后显示导航", `el('[data-overlay=true]')`)
	q.act(`location.hash = "#/"`)
	q.wait("首页数据", `el('[aria-label="今日概览"]')`)
}

func (q liveQA) onboard(tmp string) {
	q.wait("创建账本及离线标记", `has("创建账本","步骤 1/3","SQLite","本机独立账本 · 离线可用")`)
	q.wait("macOS 拖动区", `getComputedStyle(el('[data-slot=macos-drag-strip]')).getPropertyValue('--app-region').trim() === 'drag'`)
	for _, name := range []string{"ledger.db", "jwt.secret", "encryption.key"} {
		info, err := os.Stat(filepath.Join(tmp, "local-ledger", name))
		if err != nil {
			panic(err)
		}
		if !info.Mode().IsRegular() || (name != "ledger.db" && info.Mode().Perm() != 0o600) {
			panic(fmt.Sprintf("%s 文件权限异常: %v", name, info.Mode()))
		}
	}
	q.shot("01-cold-onboarding.png")
	q.auth("LocalSky", true)
	q.wait("初始化账本第 2 步", `has("初始化账本","创建首个账户") && el('[aria-label="安装步骤"] li:nth-child(2)').textContent.includes("账本")`)
	q.act(`fill('input[placeholder="例如：招行储蓄卡"]',"招行储蓄卡"); fill('input[placeholder="0.00"]',"5000")`)
	q.click("保存并继续")
	q.wait("安装完成", `has("安装完成","招行储蓄卡")`)
	q.click("进入工作台")
}

func (q liveQA) dashboard(svc *desktopService, tmp string) {
	q.wait("首页导航及数据", `el('[data-overlay=true]') && el('[aria-label="今日概览"]')`)
	q.click("记一笔")
	q.wait("支出表单", `dialog && el('input[aria-label="金额（元）"]') && has("招行储蓄卡")`)
	q.act(`fill('input[aria-label="金额（元）"]',"38.50"); fill('input[aria-label="备注"]',"午餐牛肉面")`)
	q.click("保存")
	q.wait("首页已保存支出", `!dialog && has("午餐牛肉面")`)
	poll("托盘今日支出 ¥38.50", func() (bool, error) {
		return svc.summaryText() == "sky账本 · 今日支出 ¥38.50", nil
	})
	q.wait("首页标题栏高度与红绿灯避让", `el('.sky-header-wrap')?.getBoundingClientRect().height <= 64 &&
		el('.sky-header-left')?.getBoundingClientRect().left >= 79`)
	q.shot("02-local-dashboard.png")
	mygo.RunOnMain(func() { q.win.SetSize(1440, 860) })
	q.wait("首页切换至宽屏", `window.innerWidth === 1440`)
	q.wait("宽屏顶栏与主内容左右对齐", `(() => {
		const header = el('.sky-header').getBoundingClientRect();
		const main = el('.sky-main').getBoundingClientRect();
		return Math.abs(header.left - main.left) <= 1.5 && Math.abs(header.right - main.right) <= 1.5;
	})()`)
	mygo.RunOnMain(func() { q.win.SetSize(1180, 800) })
	q.wait("首页恢复默认宽度", `window.innerWidth === 1180`)
	q.toggleAppearance(tmp)
}

func (q liveQA) toggleAppearance(tmp string) {
	const toggle = `el('.sky-header button[aria-label="切换明暗"]')`
	const dark = "document.documentElement.dataset.dark"
	q.wait("顶栏明暗按钮", toggle+` && ["true","false"].includes(`+dark+`)`)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	before, err := q.win.Page().EvalContext(ctx, "return "+dark+";")
	if err != nil {
		panic(err)
	}
	initial := mygo.Theme.Source()
	fmt.Printf("切换前 dark=%v source=%s\n", before, initial)
	switchTo := func(wantDark bool) {
		want := mygo.ThemeLight
		if wantDark {
			want = mygo.ThemeDark
		}
		q.act(toggle + ".click()")
		q.wait("页面明暗切换", fmt.Sprintf(`%s === "%t"`, dark, wantDark))
		poll("原生主题及持久化 "+string(want), func() (bool, error) {
			src := mygo.Theme.Source()
			state := loadAppearance(tmp)
			if src != want || state.Mode != string(want) || state.Dark != wantDark {
				return false, fmt.Errorf("source=%s appearance.json=%+v", src, state)
			}
			return true, nil
		})
	}
	switchTo(before == "false")
	q.shot("02b-theme-toggled.png")
	switchTo(before == "true")
}

func (q liveQA) quickAdd(show func(), open func(string), health string) {
	mode := parseQuickDeepLink("skyledger://quick-add")
	if mode != "quick" {
		panic("无法解析 quick-add")
	}
	mygo.RunOnMain(func() { open(mode) })
	q.wait("深链快记弹窗", `dialog && dialog.querySelector('input[aria-label="金额（元）"]')`)
	q.shot("03-quick-add-modal.png")
	q.click("关闭")
	q.wait("快记关闭", "!dialog")
	mygo.RunOnMain(func() { q.win.Close() })
	poll("关窗驻留", func() (bool, error) { return !q.win.IsVisible(), nil })
	if err := checkHealth(health); err != nil {
		panic(err)
	}
	mygo.RunOnMain(show)
	poll("恢复窗口", func() (bool, error) { return q.win.IsVisible(), nil })
}

func (q liveQA) settings() {
	q.act(`location.hash = "#/settings"`)
	const serverBtn = `[...document.querySelectorAll('button')].find(b => b.getClientRects().length && !b.disabled && b.textContent.includes('服务连接'))`
	q.wait("设置页服务连接入口", serverBtn)
	q.act(serverBtn + `.click()`)
	q.wait("数据连接", `el('[data-slot="drawer-content"]') && has("服务连接与加密","数据连接","服务器地址") && el('input[inputmode=url]')`)
}

func (q liveQA) switchServers(remote string) {
	q.act(fmt.Sprintf(`fill('input[inputmode=url]',%q)`, remote))
	q.click("连接服务器")
	q.wait("重载后远程登录页", `has("远程服务器","切换回本机独立账本") && button("登录")`)
	q.auth("Sky", false)
	q.wait("远程首页", `localStorage.getItem("server") &&
		localStorage.getItem("sky_last_user_v2:" + localStorage.getItem("server")) === "Sky"`)
	q.shot("05-remote-connected.png")
	q.settings()
	q.click("切换回本机独立账本")
	q.wait("重载后本机登录页", `has("本机独立账本 · 离线可用") && button("登录") && !localStorage.getItem("server")`)
	q.auth("LocalSky", false)
	q.wait("本机账户与交易仍在", `has("午餐牛肉面","招行储蓄卡")`)
	q.shot("06-back-to-local.png")
}
