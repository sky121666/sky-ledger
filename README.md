# 个人账本 V2

一套 React 前端跑 Web、macOS、Windows、iOS 和 Android。Go 按业务模块组织，编译成一个服务程序，同时提供 API 和网页，数据存在 SQLite。金额统一用整数分，字段以 [API 契约](contracts/api-contract.md) 为准。

首页拉取 `GET /api/v1/widgets/bundle` 后，把最新快照交给桌面托盘或手机上的 Bento 小组件。iOS 用 App Group 和 WidgetKit，Android 用 SharedPreferences 和 AppWidget。组件展示上次同步结果，刷新受系统调度影响。应用关闭时不会独立联网。

## Docker 启动

在仓库根目录执行。可先在本地 .env 中配置随机的 LEDGER_JWT_SECRET，避免重启后会话失效。不要提交密钥。

```sh
docker compose up -d --build
curl -fsS http://localhost:8088/api/v1/health
```

打开 http://localhost:8088 初始化账户。数据卷为 personal-ledger-live-data，数据库路径为 /data/ledger.db。入口脚本准备卷权限后，以 UID 10001 运行服务。升级前备份数据库，保留数据时不要使用 `docker compose down -v`。跨设备使用时填写手机或电脑可访问的服务地址，优先使用 HTTPS。

## macOS 和 Windows

安装 Node 26.15.0、pnpm 12.29.0、Rust 稳定版。macOS 需要 Xcode 命令行工具，Windows 需要 MSVC C++ 构建工具和 WebView2。在目标系统分别构建。

```sh
cd client
pnpm install --frozen-lockfile
pnpm dlx @tauri-apps/cli@2 dev
# 退出开发模式后打包
pnpm dlx @tauri-apps/cli@2 build
```

产物位于 src-tauri/target/release/bundle。关闭窗口后仍可从托盘打开或退出。Cmd/Ctrl + Shift + L 和托盘快记会唤起窗口，前端需通过 Tauri event.listen 监听 `ledger:quick-add`。macOS 菜单栏显示今日金额，Windows 通过托盘提示和菜单显示。

## iOS 和 Android

在 client 目录首次初始化。已有 Capacitor 工程可跳过 init 和对应的 add。iOS 需要 Xcode，Android 需要 Android Studio。

```sh
pnpm add @capacitor/core @capacitor/app @capacitor/ios @capacitor/android
pnpm add -D @capacitor/cli
pnpm exec cap init "个人账本" com.skyapp.personalledger --web-dir dist
pnpm build
pnpm exec cap add ios
pnpm exec cap add android
pnpm exec cap sync
pnpm exec cap open ios
pnpm exec cap open android
```

按 [iOS 三步接入](native/ios/README.md) 或 [Android 三步接入](native/android/README.md) 注册插件、组件和深链。前端更新后重新执行 `pnpm build && pnpm exec cap sync`。快记深链只应打开待确认表单。通知监听需用户单独授权。

## 本地检查

```sh
node scripts/verify-architecture.mjs
(cd backend && go vet ./... && go test -race ./...)
(cd client && pnpm install --frozen-lockfile && pnpm typecheck && pnpm test && pnpm build)
```
