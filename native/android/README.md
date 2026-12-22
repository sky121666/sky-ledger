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
| `setPendingNotificationScope` | `{ scope }` | Promise | 绑定采集范围，空串解绑 |
| `peekPendingNotifications` | `{ scope }` | `{ scope, items: [{ hash, amount_cents, merchant, source, created_at }] }` | 读取当前范围的提醒，保留原生记录 |
| `ackPendingNotifications` | `{ scope, hashes: string[] }` | Promise | 前端保存成功后按标识幂等确认 |

## 深链、队列与隐私说明

- 前端 `client/src/platform/bridge.ts` 已处理冷/热启动的 `skyledger://quick-add` 与 `skyledger://ai-quick-entry`，校验后打开待确认表单。
- 仅在解锁并确认主用户主账本身份后绑定 `scope`，格式为 `<服务器 origin>:<用户 ID>`，后台沿用绑定。未绑定、已退出、成员及子账本不采集。切服或切账本时先解绑，连续两次失败会中止切换。强制退出不等待插件恢复。
- 仅匹配白名单应用包与带币种的支出文本，不保存原文，不自动入账。发布时间或有效的原始通知时间早于当前绑定时忽略。各范围独立保存，拒绝读取或确认其他范围的记录。
- 原生与前端各保留最多 `100` 条待办及 `256` 个去重标识。原生满时拒收新项，不标为已见。前端满时新提醒留在原生，腾出空间后下次激活重试。仅确认已写入并读回的有效记录，确认失败后重放不会让已处理提醒重新出现。
- 升级时隔离旧版无归属的原生 `queue` 与 `seen`，不推测归属。保留前端已有明确服务器和用户归属的数组，首次写入时升级为带去重标识的缓存。
- Android 备份规则应排除 `ledger_pending_v2` 与 `ledger_widget_v2` 两个偏好文件。
- 通知解析器单元测试可用 Gradle 分发包自带 Kotlin 编译器运行：
  ```sh
  GRADLE_LIB=/path/to/gradle/lib sh tests/run.sh
  ```
  同时设置 `ANDROID_JAR`（SDK 平台的 android.jar）和 `JSON_JAR`（org.json 的 JVM 实现）可额外运行支付队列测试，使用内存 SharedPreferences 模拟读写与提交失败。
