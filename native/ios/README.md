# iOS 原生接入指南（iOS 17+）

## 三步接入

1. 在仓库根目录按 [多端构建](../../README.md#多端构建) 运行 `node scripts/prepare-mobile.mjs`。脚本为 App 目标接入 `LedgerNativeBridge`、`LedgerViewController` 和 `LedgerBentoWidget.swift`，配置隐私说明与 `skyledger` URL Scheme。
2. 如需小组件，在 Xcode 新建 Widget Extension，关闭配置 Intent 并移除模板入口。将已有的 `LedgerBentoWidget.swift` 同时加入 Extension 目标，仅在 Extension 的所有构建配置中将 `LEDGER_WIDGET` 加入 Active Compilation Conditions。为两个目标配置签名，并启用同一 App Group `group.com.skyapp.skyledger`。
3. 运行 App，填写服务地址并登录。打开首页后即可从桌面添加已配置的「sky账本」小组件。调试时在 Xcode 选择 Extension scheme 与对应尺寸。

## `LedgerWidget` 插件接口

| 方法 | 参数 | 返回 | 说明 |
| :--- | :--- | :--- | :--- |
| `syncWidgetBundle` | `{ bundle }` 或 `{ json }` | Promise | 写入共享目录 `widget_bundle_v2.json`；退出登录或隐藏金额时传 `{ json: "" }` 清除缓存 |
| `authenticateBiometric` | 无 | `{ authenticated }` | Face ID / Touch ID 解锁校验 |
| `scanBarcode` | `{ imageBase64 }` | `{ code }` | 接受无前缀 JPEG 帧；相机取景由宿主实现 |
| `openWidgetSettings` | 无 | Promise | 打开 App 系统设置页（组件编辑需长按桌面组件） |

## 深链与隐私说明

- 前端 `client/src/platform/bridge.ts` 已监听 `getLaunchUrl()` 与 `appUrlOpen`，仅接受 `skyledger://quick-add` 与 `skyledger://ai-quick-entry`，登录后打开待确认表单。
- 小组件展示上次同步快照，刷新时机由系统 WidgetKit 调度，App 关闭时不会独立联网；锁屏显示内容受系统隐私设置影响。
