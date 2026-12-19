# iOS 接入（iOS 17+）

1. 按根目录说明生成 Capacitor 工程。在 Xcode 新建 Widget Extension，关闭配置 Intent，移除模板入口。将 LedgerWidgets/LedgerBentoWidget.swift 拖入 **App 和 Extension 两个 target**，仅在 Extension 的 Active Compilation Conditions 所有配置追加 `LEDGER_WIDGET`。双方签名都添加 App Groups，勾选 `group.com.skyapp.personalledger`。
2. 仅把 Plugins/LedgerNativeBridge.swift 加入 App。给 App 的 Info.plist 添加 `NSFaceIDUsageDescription`，在 URL Types 注册 `personalledger`。将 storyboard 根控制器切换为以下子类，并把 Module 设为 App。
   ```swift
   import Capacitor
   final class LedgerViewController: CAPBridgeViewController {
       override func capacitorDidLoad() {
           bridge?.registerPluginInstance(LedgerNativeBridge())
       }
   }
   ```
3. 运行 App，登录后打开首页，长按桌面添加“个人账本”。用 Capacitor App 的 `getLaunchUrl()` 和 `appUrlOpen` 处理冷启动和热启动，仅接受 `personalledger://quick-add` 与 `personalledger://ai-quick-entry`，登录后再打开对应表单。调试时在 Xcode 选择 Extension scheme 和目标尺寸。

插件名为 `LedgerWidget`。调用 `syncWidgetBundle({bundle})` 或传序列化的 `{json}`，退出登录或隐藏金额时传 `{json:""}` 清除缓存。快照写入共享目录的 widget_bundle_v2.json，系统决定刷新时间。锁屏显示受系统隐私设置影响。

`authenticateBiometric()` 返回 `{authenticated}`。`scanBarcode({imageBase64})` 接受无前缀的 JPEG 帧并返回 `{code}`，相机取景由宿主实现，使用摄像头时需声明 NSCameraUsageDescription。`openWidgetSettings()` 只能打开 App 系统设置，编辑组件需长按组件。
