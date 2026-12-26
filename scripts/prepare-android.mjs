import fs from "node:fs"
import path from "node:path"
import { readMobileVersion } from "./mobile-version.mjs"

function configureStyles(file) {
  const original = fs.readFileSync(file, "utf8")
  const styles = original.replace(/<style\b[^>]*>[\s\S]*?<\/style>/g, style => {
    const name = style.match(/^<style\b[^>]*\bname="([^"]+)"/)?.[1]
    if (name === "AppTheme") {
      const parent = 'parent="Theme.AppCompat.DayNight.NoActionBar"'
      return style.replace(/^<style\b[^>]*>/, tag =>
        tag.includes("parent=") ? tag.replace(/parent="[^"]*"/, parent) : tag.replace(">", ` ${parent}>`))
    }
    if (name !== "AppTheme.NoActionBar" && name !== "AppTheme.NoActionBarLaunch") return style
    const items = { "android:windowBackground": "@color/ledger_launch_bg" }
    if (name === "AppTheme.NoActionBar") items["android:windowLayoutInDisplayCutoutMode"] = "shortEdges"
    else items.windowSplashScreenBackground = "@color/ledger_launch_bg"
    for (const [key, value] of Object.entries(items)) {
      const pattern = new RegExp(`<item name="${key}">[^<]*</item>`)
      const item = `<item name="${key}">${value}</item>`
      style = pattern.test(style) ? style.replace(pattern, item)
        : style.replace(/\s*<\/style>$/, `\n        ${item}\n    </style>`)
    }
    return style
  })
  if (styles !== original) fs.writeFileSync(file, styles)
}

export function configureAndroid(clientDir, nativeDir) {
  const versionInfo = readMobileVersion(path.resolve(nativeDir, ".."))
  const androidApp = path.join(clientDir, "android", "app")
  const javaBase = path.join(androidApp, "src", "main", "java", "com", "skyapp", "skyledger")
  const resBase = path.join(androidApp, "src", "main", "res")

  for (const sub of ["bridge", "widget", "notification", "platform"]) {
    fs.cpSync(path.join(nativeDir, "android", sub), path.join(javaBase, sub), { recursive: true })
  }
  fs.cpSync(path.join(nativeDir, "android", "res"), resBase, { recursive: true })

  configureStyles(path.join(resBase, "values", "styles.xml"))

  // Enable biometric dependency idempotently in app/build.gradle.
  const gradlePath = path.join(androidApp, "build.gradle")
  const original = fs.readFileSync(gradlePath, "utf8")
  const namePattern = /^([ \t]*versionName[ \t]+)"[^"\r\n]*"/m
  const codePattern = /^([ \t]*versionCode[ \t]+)(\d+)(?=[ \t]*(?:\/\/|$))/m
  if (!namePattern.test(original)) throw Error("build.gradle versionName missing or unsupported")
  if (!codePattern.test(original)) throw Error("build.gradle versionCode missing or unsupported")
  let gradle = original
    .replace(namePattern, `$1"${versionInfo.version}"`)
    .replace(codePattern, (_, prefix, code) => prefix + Math.max(Number(code), versionInfo.versionCode))
  const bioDep = 'implementation "androidx.biometric:biometric:1.1.0"'
  if (!gradle.includes("androidx.biometric:biometric")) {
    gradle = gradle.replace(
      "dependencies {",
      `dependencies {\n    ${bioDep}`,
    )
  }
  if (gradle !== original) fs.writeFileSync(gradlePath, gradle)

  // Capacitor initializes its bridge in super.onCreate, including when upgrading an existing app.
  const mainActPath = path.join(javaBase, "MainActivity.java")
  let mainAct = fs.readFileSync(mainActPath, "utf8")
  const onCreate = "super.onCreate(savedInstanceState);"
  if (!mainAct.includes(onCreate)) throw Error("MainActivity.onCreate missing")
  for (const line of [
    "com.skyapp.skyledger.bridge.LedgerNativePlugin.prepareWebView();",
    "registerPlugin(com.skyapp.skyledger.bridge.LedgerNativePlugin.class);",
    "registerPlugin(com.skyapp.skyledger.platform.LedgerAndroidPlugin.class);",
  ]) {
    if (!mainAct.includes(line)) mainAct = mainAct.replace(onCreate, `${line}\n        ${onCreate}`)
  }
  fs.writeFileSync(mainActPath, mainAct)

  const manifestPath = path.join(androidApp, "src", "main", "AndroidManifest.xml")
  let manifest = fs.readFileSync(manifestPath, "utf8")
  const vars = fs.readFileSync(path.join(clientDir, "android", "variables.gradle"), "utf8")
  const target = Number(vars.match(/^\s*targetSdkVersion\s*=\s*(\d+)/m)?.[1])
  if (!target) throw Error("Android targetSdkVersion missing")
  const permissions = ["CAMERA", "USE_BIOMETRIC"]
  if (target >= 37) permissions.push("ACCESS_LOCAL_NETWORK")
  for (const name of permissions) {
    if (!manifest.includes(`android.permission.${name}`)) {
      manifest = manifest.replace("</manifest>", `    <uses-permission android:name="android.permission.${name}" />\n</manifest>`)
    }
  }
  manifest = manifest.replace(/<application\b[^>]*>/, tag => {
    if (!tag.includes("android:usesCleartextTraffic=")) {
      tag = tag.replace("<application", '<application android:usesCleartextTraffic="true"')
    }
    const rules = { fullBackupContent: "ledger_backup_rules", dataExtractionRules: "ledger_data_extraction_rules" }
    for (const [key, file] of Object.entries(rules)) {
      const attr = `android:${key}="@xml/${file}"`
      const existing = new RegExp(`android:${key}\\s*=\\s*["'][^"']*["']`)
      tag = existing.test(tag) ? tag.replace(existing, attr) : tag.replace(/>$/, `\n        ${attr}>`)
    }
    return tag
  })
  if (!manifest.includes('android:host="quick-add"')) {
    const deepLink = `
            <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="skyledger" android:host="quick-add" />
                <data android:scheme="skyledger" android:host="ai-quick-entry" />
                <data android:scheme="skyledger" android:host="pair" />
            </intent-filter>`
    manifest = manifest.replace("</activity>", `${deepLink}\n        </activity>`)
  } else if (!manifest.includes('android:host="pair"')) {
    manifest = manifest.replace(
      '<data android:scheme="skyledger" android:host="ai-quick-entry" />',
      '<data android:scheme="skyledger" android:host="ai-quick-entry" />\n                <data android:scheme="skyledger" android:host="pair" />',
    )
  }
  if (!manifest.includes(".widget.LedgerBentoWidgetProvider")) {
    const components = `
        <receiver
            android:name=".widget.LedgerBentoWidgetProvider"
            android:exported="false">
            <intent-filter>
                <action android:name="android.appwidget.action.APPWIDGET_UPDATE" />
            </intent-filter>
            <meta-data
                android:name="android.appwidget.provider"
                android:resource="@xml/ledger_bento_widget_info" />
        </receiver>

        <service
            android:name=".notification.PaymentNotificationService"
            android:permission="android.permission.BIND_NOTIFICATION_LISTENER_SERVICE"
            android:exported="true">
            <intent-filter>
                <action android:name="android.service.notification.NotificationListenerService" />
            </intent-filter>
        </service>`
    manifest = manifest.replace("</application>", `${components}\n    </application>`)
  }
  fs.writeFileSync(manifestPath, manifest)
  console.log("[prepare-mobile] Android native integration applied.")
}
