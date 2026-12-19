# Android 接入（minSdk 26+）

1. 按根目录说明生成 Capacitor 工程。启用 Kotlin，使用命名空间 `com.skyapp.personalledger`。把 widget、bridge、notification 复制到 app/src/main/java/com/skyapp/personalledger 下，把 res 合并进 app/src/main/res。添加依赖 `implementation("androidx.biometric:biometric:1.1.0")`。在 MainActivity 的 onCreate 中，于 super.onCreate 前调用 `registerPlugin(com.skyapp.personalledger.bridge.LedgerNativePlugin.class);`（Java）。
2. 在 AndroidManifest.xml 根下声明 `<uses-permission android:name="android.permission.USE_BIOMETRIC"/>`。将以下组件加入 application，并将最后的 intent-filter 单独放入已导出的 MainActivity，保留原启动过滤器。
   ```xml
   <receiver android:name=".widget.LedgerBentoWidgetProvider" android:exported="false">
     <intent-filter><action android:name="android.appwidget.action.APPWIDGET_UPDATE"/></intent-filter>
     <meta-data android:name="android.appwidget.provider" android:resource="@xml/ledger_bento_widget_info"/>
   </receiver>
   <service android:name=".notification.PaymentNotificationService"
       android:permission="android.permission.BIND_NOTIFICATION_LISTENER_SERVICE" android:exported="true">
     <intent-filter><action android:name="android.service.notification.NotificationListenerService"/></intent-filter>
   </service>

   <!-- 仅放在 MainActivity 内 -->
   <intent-filter>
     <action android:name="android.intent.action.VIEW"/>
     <category android:name="android.intent.category.DEFAULT"/>
     <category android:name="android.intent.category.BROWSABLE"/>
     <data android:scheme="personalledger" android:host="quick-add"/>
     <data android:scheme="personalledger" android:host="ai-quick-entry"/>
   </intent-filter>
   ```
3. 构建运行并登录，打开首页后添加桌面小组件。通过 Capacitor App 的 getLaunchUrl 和 appUrlOpen 接收上述两条链接，校验后打开表单。只有用户主动启用快记时才引导其在系统设置授予通知使用权。关闭权限可停止监听。

插件 `LedgerWidget` 支持 `syncWidgetBundle({bundle})` 或 `{json}`，退出或隐藏金额时传空字符串 json 清除快照。`authenticateBiometric()` 返回 `{authenticated}`。通知只匹配白名单包和带币种的支出，可能漏判或误判。不会自动入账。设备本地保留最近 100 条待确认记录和 256 个去重标识，不保存通知原文。仅在解锁后调用 `drainPendingNotifications()`，一次取出并清空 `{items:[{hash,amount_cents,merchant,source,created_at}]}`，由宿主持久化待确认项。队列按设备保存，多账户切换时应处理旧队列。备份规则应排除 ledger_pending_v2 和 ledger_widget_v2 两个偏好文件。

解析器测试可用 Gradle 分发包自带的 Kotlin 编译器执行。在本目录运行 `GRADLE_LIB=/path/to/gradle/lib sh tests/run.sh`。
