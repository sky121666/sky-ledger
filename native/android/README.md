# Android 原生接入指南（minSdk 26+）

## 三步接入

1. 按根目录 [README.md](../../README.md) 生成 Capacitor 工程，启用 Kotlin，包名使用 `com.skyapp.skyledger`。将 `widget`、`bridge`、`notification` 复制到 `app/src/main/java/com/skyapp/skyledger` 下，合并 `res` 至 `app/src/main/res`。在模块 Gradle 添加依赖：
   ```kotlin
   implementation("androidx.biometric:biometric:1.1.0")
   ```
   在 `MainActivity.onCreate` 中、`super.onCreate` 之前注册插件：
   ```java
   registerPlugin(com.skyapp.skyledger.bridge.LedgerNativePlugin.class);
   ```
2. 在 `AndroidManifest.xml` 根节点声明 `<uses-permission android:name="android.permission.USE_BIOMETRIC"/>`，在 `<application>` 内加入小组件接收器与支付通知监听服务，并将深链过滤器单独放入已导出的 `MainActivity`（保留原有启动过滤器）：
   ```xml
   <receiver android:name=".widget.LedgerBentoWidgetProvider" android:exported="false">
     <intent-filter>
       <action android:name="android.appwidget.action.APPWIDGET_UPDATE"/>
     </intent-filter>
     <meta-data android:name="android.appwidget.provider" android:resource="@xml/ledger_bento_widget_info"/>
   </receiver>

   <service android:name=".notification.PaymentNotificationService"
       android:permission="android.permission.BIND_NOTIFICATION_LISTENER_SERVICE"
       android:exported="true">
     <intent-filter>
       <action android:name="android.service.notification.NotificationListenerService"/>
     </intent-filter>
   </service>

   <!-- 仅放在 MainActivity 内 -->
   <intent-filter>
     <action android:name="android.intent.action.VIEW"/>
     <category android:name="android.intent.category.DEFAULT"/>
     <category android:name="android.intent.category.BROWSABLE"/>
     <data android:scheme="skyledger" android:host="quick-add"/>
     <data android:scheme="skyledger" android:host="ai-quick-entry"/>
   </intent-filter>
   ```
3. 构建运行 App 并连接 sky账本服务地址（公网请用 HTTPS），登录后打开首页即可添加桌面小组件。仅在用户主动开启支付快记时引导授予通知使用权；关闭权限即停止监听。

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
