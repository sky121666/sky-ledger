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
| `drainPendingNotifications` | 无 | `{ items: [{ hash, amount_cents, merchant, source, created_at }] }` | 仅解锁后调用，一次取出并清空待确认支付队列 |

## 深链、队列与隐私说明

- 前端 `client/src/platform/bridge.ts` 已处理冷/热启动的 `skyledger://quick-add` 与 `skyledger://ai-quick-entry`，校验后打开待确认表单。
- 支付通知监听仅匹配白名单应用包与带币种支出文本，不自动入账、不保存通知原文；设备本地最多保留最近 `100` 条待确认记录与 `256` 个去重标识。多账户切换时需由宿主处理旧队列。
- Android 备份规则应排除 `ledger_pending_v2` 与 `ledger_widget_v2` 两个偏好文件。
- 通知解析器单元测试可用 Gradle 分发包自带 Kotlin 编译器运行：
  ```sh
  GRADLE_LIB=/path/to/gradle/lib sh tests/run.sh
  ```
