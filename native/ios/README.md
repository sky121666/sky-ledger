# iOS 原生接入指南（iOS 17+）

## 三步接入

1. 按根目录 [README.md](../../README.md) 生成 Capacitor 工程。在 Xcode 新建 **Widget Extension**，关闭配置 Intent 并移除模板入口。将 `LedgerWidgets/LedgerBentoWidget.swift` 加入 **App 与 Extension 两个 target**，仅在 Extension 的 *Active Compilation Conditions*（所有配置）追加 `LEDGER_WIDGET`。两个 target 均启用 App Groups 并勾选 `group.com.skyapp.skyledger`。
2. 仅将 `Plugins/LedgerNativeBridge.swift` 加入 App target。在 `Info.plist` 添加 `NSFaceIDUsageDescription`（使用摄像头扫码时另加 `NSCameraUsageDescription`），并在 URL Types 注册 `skyledger`。将 storyboard 根控制器设为以下子类（Module 设为 App）：
   ```swift
   import Capacitor

   final class LedgerViewController: CAPBridgeViewController {
       override func capacitorDidLoad() {
           bridge?.registerPluginInstance(LedgerNativeBridge())
       }
   }
   ```
3. 运行 App 并填写可访问的 sky账本服务地址（公网请用 HTTPS），登录后打开首页，长按桌面添加「sky账本」小组件。调试时在 Xcode 选择 Extension scheme 与对应尺寸。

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
