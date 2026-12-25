# Android 原生接入指南（minSdk 26+）

## 三步接入

1. 在仓库根目录按 [多端构建](../../README.md#多端构建) 运行 `node scripts/prepare-mobile.mjs`。脚本将插件、小组件、通知服务和资源写入生成的 `client/android` 工程，并配置桥接注册、生物识别权限与深链。
2. 在 Android Studio 打开 `client/android`，或在该目录执行 `./gradlew assembleDebug` 生成调试包。自定义 Kotlin 源码与资源请修改 `native/android/` 下的源文件。
3. 连接账本服务、登录并打开首页后，可添加桌面小组件。支付快记需要用户在系统设置中授予通知使用权，撤销权限即可停止监听。

## `LedgerWidget` 插件接口

| 方法 | 参数 | 返回 | 说明 |
| :--- | :--- | :--- | :--- |
| `syncWidgetBundle` | `{ bundle }` 或 `{ json }` | Promise | 同步桌面小组件快照；退出登录或隐藏金额时传 `{ json: "" }` 清除快照 |
| `authenticateBiometric` | 无 | `{ authenticated }` | 生物识别解锁校验 |
| `haptic` | `{ style?: "light" \| "medium" \| "success" }` | Promise | 触发原生触感反馈（默认 `"light"`） |
| `saveFile` | `{ name, mimeType, base64 }`，大文件另传分片字段 | `{ status }` | 非末片返回 `pending`，写入系统选择的位置后返回 `saved`，取消返回 `cancelled`，失败拒绝 Promise |
| `printPage` | `{ name }` | `{ status }` | 当前 WebView 打开系统打印面板返回 `presented`，取消返回 `cancelled`。不能据此判断 PDF 是否已保存 |
| `setPendingNotificationScope` | `{ scope }` | Promise | 绑定采集范围，空串解绑 |
| `peekPendingNotifications` | `{ scope }` | `{ scope, items: [{ hash, amount_cents, merchant, source, created_at }] }` | 读取当前范围的提醒，保留原生记录 |
| `ackPendingNotifications` | `{ scope, hashes: string[] }` | Promise | 前端保存成功后按标识幂等确认 |

单文件上限为 128 MiB。超过 512 KiB 时，每片最多 512 KiB 原始字节，独立编码 Base64 并追加 `{ id, index, final }`。同一文件保持 32 位小写十六进制 `id`、文件名和类型不变，从 `index: 0` 顺序发送，仅末片打开保存面板。中断时用同一 `id`、空 `base64` 和 `abort: true` 清理私有临时文件。详见[触感反馈、导出与打印契约](../../contracts/api-contract.md#android-与-ios-触感反馈文件导出和打印)。

## `LedgerAndroid` 插件接口

- `setAppearance({ dark, theme })` 同步 Stone 或 Zinc 的系统栏底色与图标。保留 Capacitor 的安全区、键盘处理和特定 Android 15 模拟器的 WebView 渲染修复。
- 当前目标 SDK 为 37。[Android 17 局域网权限](https://developer.android.com/privacy-and-security/local-network-permission)由宿主应用申请，WebView 沿用授权。仅点击「连接服务器」探测私有或链路本地 IP、`.local`、`.lan`、`.home.arpa` 地址时调用 `requestLocalNetwork()`。旧系统直接放行，启动、自动同步、公网与回环地址不申请。自定义域名解析到内网时可改用内网 IP 或在系统设置授权。拒绝后可在应用权限中允许「附近的设备」再重试。

## 深链、队列与隐私说明

- 前端 `client/src/platform/bridge.ts` 已处理冷/热启动的 `skyledger://quick-add` 与 `skyledger://ai-quick-entry`，校验后打开待确认表单。
- 仅在解锁并确认主用户主账本身份后绑定 `scope`，格式为 `<服务器 origin>:<用户 ID>`，后台沿用绑定。未绑定、已退出、成员及子账本不采集。切服或切账本时先解绑，连续两次失败会中止切换。强制退出不等待插件恢复。
- 仅匹配白名单应用包与带币种的支出文本，不保存原文，不自动入账。发布时间或有效的原始通知时间早于当前绑定时忽略。各范围独立保存，拒绝读取或确认其他范围的记录。
- 原生与前端各保留最多 `100` 条待办及 `256` 个去重标识。原生满时拒收新项，不标为已见。前端满时新提醒留在原生，腾出空间后下次激活重试。仅确认已写入并读回的有效记录，确认失败后重放不会让已处理提醒重新出现。
- 升级时隔离旧版无归属的原生 `queue` 与 `seen`，不推测归属。保留前端已有明确服务器和用户归属的数组，首次写入时升级为带去重标识的缓存。
- [Android 自动备份和设备迁移](https://developer.android.com/identity/data/autobackup)排除 `ledger_pending_v2.xml`、`ledger_widget_v2.xml` 和 `app_webview`，避免迁移待办、组件金额和 WebView 会话。换机前请先同步离线记录。Capacitor 在调试和发布包均关闭桥接日志。
- 在仓库根目录执行 `node --test scripts/prepare-android.test.mjs`。检查基于 `dist/` 下临时生成的 Capacitor 工程，覆盖日志、权限、备份、原生配色和重复接入。
- 通知解析器单元测试可用 Gradle 分发包自带 Kotlin 编译器运行：
  ```sh
  GRADLE_LIB=/path/to/gradle/lib sh tests/run.sh
  ```
  同时设置 `ANDROID_JAR`（SDK 平台的 android.jar）和 `JSON_JAR`（org.json 的 JVM 实现）可额外运行支付队列和小组件快照测试，使用内存 SharedPreferences 模拟读写与提交失败。

## 小组件与发布检查

- 桌面提供一种可横纵调整的布局，最小尺寸声明为 220 × 156 dp。小组件使用最近一次主应用同步的快照，没有定时联网刷新。接收清空指令或读到损坏快照时显示「打开 sky账本同步」。
- 在仓库根目录运行 `node native/check-signing.mjs android` 可预检手动签名输入。它只检查仓库外可读非空文件的绝对路径 `ANDROID_KEYSTORE_PATH` 和环境项 `ANDROID_KEY_ALIAS`、`ANDROID_KEYSTORE_PASSWORD`、`ANDROID_KEY_PASSWORD` 是否具备。脚本不读取文件内容、不输出值、不向 Gradle 注入签名。通过预检后仍需核对发布版本并单独签名。
