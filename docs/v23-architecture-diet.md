# V2.3 架构瘦身与 Capacitor 退场计划

本文档记录 sky账本 V2.3 在统一 MyGo 本地 Go 核心架构下的单一真相源守卫、二进制/APK 体积瘦身措施，以及剩余 Capacitor / `native/` / 前端离线代码的现状清点与三步退场计划。

---

## 1. Local-Go 单一真相源守卫（Single-Source-of-Truth）

在统一 MyGo 本地核心模式（`isLocalGoRuntime()`：桌面端或 MyGo 移动端同源/回环本地 Go SQLite + `localSyncEngine`，且未显式直连远程 `server()`）下，**本地 Go SQLite 是唯一真相源**：

- **离线路由与网络状态**（`client/src/platform/offlineRoutes.ts`、`bridgeState.ts`、`core.ts`）：
  - `isLocalGoRuntime()` 为 `true` 时，`shouldCacheGet()` 恒为 `false`，`isOffline()` 恒为 `false`，`networkUnavailable()` 恒为 `false`。
  - TanStack Query 自动切换为 `networkMode: "always"`，飞行模式下请求仍直达同源本地 Go，不触发离线暂停。
- **IndexedDB 与前端 Outbox 旁路**（`offlineStore.ts`、`syncState.ts`、`syncQueue.ts`、`bridge.ts`）：
  - `putSnapshot` / `getSnapshot` / `listOutbox` / `mutateOutbox` / `putOutboxItem` / `deleteOutboxItem` / `otherQueuedBooks` 全部空操作旁路。
  - `saveTransactionOfflineAware`、`deleteTransactionOfflineAware` 直连 `/api/v1/transactions`，不再静默降级写入 IndexedDB 或旧版 `localStorage`。
  - `startSyncLoop` 仅同步当前用户上下文，不挂载快照叠加层（`setSnapshotOverlay(null)`）、不迁移旧队列、不启动 30s 轮询。
- **远程直连兼容**：当桌面/移动端显式配置远程 `server()` 或在普通浏览器 Web 模式下运行时，`isLocalGoRuntime()` 为 `false`，原有离线快照与 Outbox 能力保持完整。
- **回归测试**：`client/src/platform/localRuntimeSingleSource.test.ts` 覆盖 `darwin` / `android` / `ios` 三端 MyGo 本地核心与远程直连切换场景。

---

## 2. 二进制与 Android APK 安全瘦身

经核查 `mygo` v1.0.0-beta.16 构建实现，MyGo 已默认启用 `-trimpath` 与 `-ldflags="-s -w"`。V2.3 落地的三项零风险瘦身优化：

| 优化项 | 修改位置 | 效果与原理 |
| --- | --- | --- |
| 移除重复前端嵌入 | `desktop/mygo.json` 移除 `"frontendDist"` | `desktop/embed_frontend.go` 已通过 `//go:embed all:webdist` 嵌入前端并在 `main.go` 接管 `mygo://` 协议；此前 `frontendDist` 导致 `mygo build` 通过 `-overlay` 二次打包整份 `client/dist`，移除后全平台二进制减少 ~1.5 MB 冗余 |
| 启用 Gin `nomsgpack` 标签 | `.github/workflows/release-desktop.yml` 设置 `GOFLAGS="-tags=nomsgpack"` | 项目全栈仅使用 JSON，无 msgpack 依赖；裁剪 `ugorji/go/codec` 后本地实测桌面二进制从 **34 MB 降至 29 MB（-5 MB / -14.7%）** |
| 启用 Android JNI 库压缩 | `desktop/mygo.json` 新增 `android.extractNativeLibs: true` | MyGo 默认以不压缩（`STORE`）方式把 `libmygoapp.so` 打进 APK（导致 40.7 MB）；开启后 AGP 使用 `DEFLATE` 压缩 `libmygoapp.so`，直装 APK 下载体积预计缩减 **~55–65%（降至 ~13–16 MB）**，同时保留 MyGo 内置的 16 KB 页对齐链接参数 |

---

## 3. 剩余 Capacitor / `native/` / 前端离线资产清点

### 3.1 `native/` 原生扩展与桥接

| 路径 | 职责 | 当前保留原因 |
| --- | --- | --- |
| `native/ios/LedgerWidgets/*` | iOS WidgetKit 主屏便当小组件（App Group 共享快照） | 等待正式 Apple Developer Team ID 与 Provisioning Profile 以挂载到 `desktop/mygo.json` 的 `ios.extensions` |
| `native/ios/LedgerShareExtension/*` | iOS 系统分享扩展（接收账单截图/文本） | 同上，需与主 App 共享 App Group 并随 `.appex` 签名打包 |
| `native/ios/Plugins/*`、`native/ios/tests/*` | Capacitor iOS 原生导出、外观与桥接测试 | 过渡期兼容 Capacitor iOS 构建链路及 `scripts/prepare-ios.test.mjs` |
| `native/android/notification/*` | Android 微信/支付宝付款通知监听与解析 | 需迁移为 MyGo Android 原生插件（`desktop/plugins/skyledger-mobile/`）后再下线 |
| `native/android/widget/*`、`native/android/res/*` | Android 桌面小组件与资源 | 同上，待迁入 MyGo Android 插件资源目录 |
| `native/android/bridge/*`、`platform/*`、`tests/*` | Capacitor Android SAF 文件导出、渲染与测试 | 过渡期兼容 `scripts/prepare-android.mjs` 与现有 CI 门禁 |
| `native/check-signing.mjs` + `*.test.mjs`、`scripts/prepare-{ios,android,mobile}.mjs` | 移动端工程准备与签名校验脚本 | CI `mobile-ops` 任务仍持续校验，直至 Capacitor 壳完全退役 |

### 3.2 前端 Capacitor 与离线队列模块（`client/src/platform/`）

| 文件 | 职责 | 当前保留原因 |
| --- | --- | --- |
| `ledgerNative.ts`、`nativePayments.ts`、`android.ts`、`fileExport.ts`、`appearance.ts`、`widgetBridge.ts` | Capacitor 插件封装（生物识别、支付通知、文件保存、外观、小组件） | MyGo 移动端已走 `window.mygo.call("Mobile.*")`；Capacitor 壳未彻底移除前保持双端兼容 |
| `offlineStore.ts`、`syncQueue.ts`、`syncOutbox.ts`、`syncState.ts`、`syncSnapshots.ts`、`syncOverlay.ts`、`syncOverlayHelpers.ts`、`syncTotals.ts`、`deltaSync.ts` | 前端 IndexedDB 快照、离线写入 Outbox 与乐观叠加层 | **仅服务于 Web 浏览器及桌面/移动端显式直连远程服务器场景**；MyGo 本地核心模式已由 `isLocalGoRuntime()` 完全旁路 |
| `client/package.json` 中的 `@capacitor/*` 依赖 | Capacitor 运行时与 CLI | 供上述过渡期壳与测试使用 |

---

## 4. Capacitor 三步退场计划

### Step 1：MyGo Android 原生插件补齐（V2.3.x）
1. 将 `native/android/notification/PaymentNotification{Parser,Service}.kt` 与 `native/android/widget/*` 迁入 `desktop/plugins/skyledger-mobile/`，通过 `window.mygo.call("Mobile.*")` 暴露支付收件箱与小组件刷新。
2. 在实机完成 MyGo Android APK 的收件箱监听、桌面小组件、SAF 导出与生物识别回归验收。
3. 移除 `scripts/prepare-android.mjs`、`native/android/` 与 `@capacitor/android`。

### Step 2：iOS Apple Developer Team ID 就绪与 `.appex` 接入（V2.4）
1. 获取正式 Apple Developer Team ID、App Group（`group.com.skyapp.skyledger`）与签名证书，在 `desktop/mygo.json` 的 `ios.extensions` 中正式挂接 `LedgerWidgets` 与 `LedgerShareExtension`。
2. 在真机 / TestFlight 验证 MyGo iOS IPA 的小组件、系统分享、生物识别与安全区适配。
3. 移除 `scripts/prepare-ios.mjs`、`scripts/ios-project.mjs`、`native/ios/Plugins/` 与 `@capacitor/ios`。

### Step 3：彻底清理 Capacitor 依赖与纯 Web 离线边界收口（V2.5）
1. 移除 `client/package.json` 中的 `@capacitor/core`、`@capacitor/app`、`@capacitor/cli` 以及 `scripts/prepare-mobile.mjs`、`native/check-signing.mjs`，同步精简 CI `mobile-ops`。
2. 清理 `client/src/platform/` 中所有 `Capacitor.isNativePlatform()` 分支，`platformBridge.ts` 仅保留 `mygo`（桌面/iOS/Android）与 `web` 两种运行时。
3. 评估是否保留纯 Web/PWA 的轻量离线只读缓存；若仅支持服务端直连与 MyGo 本地核心，可将 `syncOutbox` / `syncOverlay` / `syncTotals` 整体下线，进一步缩减前端包体积。
