# iOS 原生接入指南

## 构建与签名

1. 按[多端构建](../../README.md#多端构建)安装依赖并构建前端，在仓库根目录运行 `node scripts/prepare-mobile.mjs`。脚本将 `Plugins/` 目录下的 Swift 文件注册到主应用，在应用内嵌入 WidgetKit 扩展与 Share Extension，并合并三个目标的 App Groups 权限。修改原生代码后重新运行脚本。
2. 在 Xcode 为三个目标选择同一开发团队。真机和发版需要在 Apple Developer 为三个 App ID 同时授权 `group.com.skyapp.skyledger`，并检查签名和描述文件包含该权限。手动签名时需分别选择对应的描述文件。模拟器的本地签名无法验证这些授权。
3. 运行 App，填写服务地址并登录，打开首页同步后在桌面添加「sky账本」。如服务器位于局域网，按系统提示允许本地网络访问。

| 默认目标 | Bundle ID | 最低系统 | 构建内容 |
| --- | --- | --- | --- |
| App | `com.skyapp.skyledger` | iOS 16 | Capacitor、原生插件、共享快照模型和待处理分享存储 |
| LedgerWidgets | `com.skyapp.skyledger.LedgerWidgets` | iOS 17 | 仅扩展启用 `LEDGER_WIDGET`，使用 WidgetKit 容器背景 |
| LedgerShareExtension | `com.skyapp.skyledger.LedgerShareExtension` | iOS 16 | 轻量 Share Extension，接收纯文本与网页链接，写入 App Group `pending_share_v1.json` 后打开 `skyledger://ai-quick-entry` |

接入脚本保留主目标的系统版本、签名与自定义构建配置。新扩展的标识符以该配置的主应用 Bundle ID 为前缀。按旧指南手工建立且已引用同一份 `LedgerBentoWidget.swift` 的扩展会被复用。不要在项目或主应用级别定义 `LEDGER_WIDGET`。

安装前端依赖后可在仓库根目录运行 `node --test scripts/prepare-ios.test.mjs` 验证生成逻辑。构建 App 后，检查包内 `PlugIns/LedgerWidgets.appex`、`PlugIns/LedgerShareExtension.appex` 和三个目标的 App Groups 权限。

## LedgerWidget 插件

| 方法 | 参数 | 返回与行为 |
| --- | --- | --- |
| `syncWidgetBundle` | `{ bundle }` 或 `{ json }` | 写入共享目录的 `widget_bundle_v2.json`。传 `{ json: "" }` 清除快照并请求刷新 |
| `authenticateBiometric` | 无 | `{ authenticated }`，使用 Face ID 或 Touch ID 解锁 |
| `scanBarcode` | `{ imageBase64 }` | `{ code }`，传入无前缀 JPEG 帧 |
| `openWidgetSettings` | 无 | `{ opened }`，打开 App 系统设置。编辑小组件需长按桌面组件 |
| `consumePendingShare` | 无 | `{ text, created_at }`，原子读取并删除 App Group 中的 `pending_share_v1.json`（清洗控制字符并截断至 `<= 2000` 字符）。无待处理内容时返回空字符串 |
| `haptic` | `{ style?: "light" \| "medium" \| "success" }` | 触发原生触感反馈（默认 `"light"`），`success` 为通知反馈，其余为轻/中强度冲击反馈 |
| `setAppearance` | `{ mode?: "system" \| "light" \| "dark", dark: boolean, theme?: "stone" \| "zinc" }` | 持久化并同步窗口、控制器与 WebView 的明暗外观及背景色（浅色 `#f5f6f8` / 深色 `#0c0f14`） |
| `saveFile` | `{ name, mimeType, base64 }`，分块时追加下述字段 | `{ status }`，未传完为 `pending`，系统文件选择器完成保存或取消后为 `saved` 或 `cancelled` |
| `printPage` | `{ name }` | 调用系统打印面板。回调为 `{ status: "presented" }` 或 `{ status: "cancelled" }`。从预览另存 PDF 后关闭面板也可能返回取消，不能凭该状态判断 PDF 是否保存 |

单文件上限为 128 MiB（含）。每块最多 512 KiB 原始字节，独立编码为无前缀的 Base64。大文件每块带上同一 `name`、`mimeType` 和 `id`（32 个小写十六进制字符），`index` 从 0 递增，仅末块传 `final: true`。等待上一块的 `pending` 回执后再发送下一块。原生层校验顺序和文件信息，在私有临时目录暂存数据，末块才打开系统文件选择器。只传文件名，不传路径。

出错时 Promise 拒绝。前端应尽力用同一 `id`、文件信息和当前 `index` 发送 `{ abort: true, final: false, base64: "" }` 结束该次传输，清理完成返回 `{ status: "cancelled" }`。

## 深链与隐私

- 主应用注册 `skyledger` URL Scheme，前端仅接受 `skyledger://quick-add` 和 `skyledger://ai-quick-entry`，登录后打开待确认表单。
- Share Extension 将接收到的纯文本或网页链接清洗控制字符并截断至 `<= 2000` 字符后原子写入 App Group 的 `pending_share_v1.json`（排除备份），再仅通过无参数 `skyledger://ai-quick-entry` 唤起主应用。主应用打开 AI 快速记账模式时调用 `consumePendingShare` 原子读取并删除该文件，预填到输入框等待用户确认，不自动入账。
- 主应用按项补齐本地网络、相机、相册和 Face ID 用途说明。已有的用途说明和其他 URL Scheme 会保留。
- 组件库预览、占位和所有 `getSnapshot` 请求只展示静态说明或图标，不读取 App Group，也不展示示例金额。即使系统保留这些条目，其中也没有金额、预算进度或提醒数量。旧版本已经交给系统的预览可能保留至系统更新缓存。
- 仅已放置的小组件在非预览时间线中读取上次同步的共享快照，不独立联网。每次原子替换后排除备份。清空时主应用删除文件并请求刷新，下一次时间线读取为空时显示「打开 sky账本同步」。主屏提供小号和中号，锁屏提供圆形和矩形。实际刷新时机和锁屏隐私由系统控制。
- 在仓库根目录运行 `sh native/ios/tests/run.sh` 可验证预览零读取、缓存条目无快照、已放置时间线读取与清空、损坏文件回退。测试在 macOS 临时目录中使用合成快照和模拟的 WidgetKit 上下文，不验证真机 App Group 或系统刷新时延。
- `node native/check-signing.mjs ios` 可预检手动签名输入。它检查 `DEVELOPMENT_TEAM` 和仓库外可读非空文件的绝对路径 `IOS_APP_PROFILE_PATH`、`IOS_WIDGET_PROFILE_PATH`、`IOS_EXPORT_OPTIONS_PLIST`。前两份描述文件必须分开。脚本不读取文件内容、不输出值、不调用签名或导出，无法验证证书、App Group 授权或自动签名状态。
