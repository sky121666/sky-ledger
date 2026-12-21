import fs from "node:fs"
import path from "node:path"
import { execFileSync } from "node:child_process"

const repoRoot = process.cwd()
const clientDir = path.join(repoRoot, "client")
const distDir = path.join(clientDir, "dist")
const nativeDir = path.join(repoRoot, "native")

if (!fs.existsSync(distDir)) {
  console.error("client/dist missing. Run `pnpm --dir client build` first.")
  process.exit(1)
}

function runCap(args) {
  execFileSync("pnpm", ["exec", "cap", ...args], { cwd: clientDir, stdio: "inherit" })
}

function copyTree(src, dst) {
  fs.mkdirSync(dst, { recursive: true })
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name)
    const d = path.join(dst, entry.name)
    if (entry.isDirectory()) copyTree(s, d)
    else fs.copyFileSync(s, d)
  }
}

function ensurePlatform(name) {
  if (!fs.existsSync(path.join(clientDir, name))) {
    runCap(["add", name])
  }
}

function configureAndroid() {
  const androidApp = path.join(clientDir, "android", "app")
  const javaBase = path.join(androidApp, "src", "main", "java", "com", "skyapp", "skyledger")
  const resBase = path.join(androidApp, "src", "main", "res")

  for (const sub of ["bridge", "widget", "notification"]) {
    copyTree(path.join(nativeDir, "android", sub), path.join(javaBase, sub))
  }
  copyTree(path.join(nativeDir, "android", "res"), resBase)

  // Enable biometric dependency idempotently in app/build.gradle.
  const gradlePath = path.join(androidApp, "build.gradle")
  let gradle = fs.readFileSync(gradlePath, "utf8")
  const bioDep = 'implementation "androidx.biometric:biometric:1.1.0"'
  if (!gradle.includes("androidx.biometric:biometric")) {
    gradle = gradle.replace(
      "dependencies {",
      `dependencies {\n    ${bioDep}`,
    )
    fs.writeFileSync(gradlePath, gradle)
  }

  // Register LedgerNativePlugin before super.onCreate in MainActivity.java.
  const mainActPath = path.join(javaBase, "MainActivity.java")
  let mainAct = fs.readFileSync(mainActPath, "utf8")
  const regLine = "registerPlugin(com.skyapp.skyledger.bridge.LedgerNativePlugin.class);"
  if (!mainAct.includes(regLine)) {
    mainAct = mainAct.replace(
      "super.onCreate(savedInstanceState);",
      `${regLine}\n        super.onCreate(savedInstanceState);`,
    )
    fs.writeFileSync(mainActPath, mainAct)
  }

  // Patch AndroidManifest.xml with biometric permission, cleartext LAN, widget, listener & deep links.
  const manifestPath = path.join(androidApp, "src", "main", "AndroidManifest.xml")
  let manifest = fs.readFileSync(manifestPath, "utf8")
  if (!manifest.includes("android.permission.USE_BIOMETRIC")) {
    manifest = manifest.replace(
      '<uses-permission android:name="android.permission.INTERNET" />',
      '<uses-permission android:name="android.permission.INTERNET" />\n    <uses-permission android:name="android.permission.USE_BIOMETRIC" />',
    )
  }
  if (!manifest.includes("android:usesCleartextTraffic=")) {
    manifest = manifest.replace(
      "<application ",
      '<application android:usesCleartextTraffic="true" ',
    )
  }
  if (!manifest.includes('android:host="quick-add"')) {
    const deepLink = `
            <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="skyledger" android:host="quick-add" />
                <data android:scheme="skyledger" android:host="ai-quick-entry" />
            </intent-filter>`
    manifest = manifest.replace("</activity>", `${deepLink}\n        </activity>`)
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

function configureIOS() {
  const iosApp = path.join(clientDir, "ios", "App")
  const appSrc = path.join(iosApp, "App")

  fs.copyFileSync(
    path.join(nativeDir, "ios", "Plugins", "LedgerNativeBridge.swift"),
    path.join(appSrc, "LedgerNativeBridge.swift"),
  )
  fs.copyFileSync(
    path.join(nativeDir, "ios", "LedgerWidgets", "LedgerBentoWidget.swift"),
    path.join(appSrc, "LedgerBentoWidget.swift"),
  )

  const vcPath = path.join(appSrc, "LedgerViewController.swift")
  fs.writeFileSync(
    vcPath,
    `import Capacitor

final class LedgerViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(LedgerNativeBridge())
    }
}
`,
  )

  const capViewPath = path.join(appSrc, "CapacitorView.swift")
  let capView = fs.readFileSync(capViewPath, "utf8")
  if (capView.includes("CAPBridgeViewController()")) {
    capView = capView.replace("CAPBridgeViewController()", "LedgerViewController()")
    fs.writeFileSync(capViewPath, capView)
  }

  // Register the 3 Swift files in App.xcodeproj/project.pbxproj idempotently.
  const pbxPath = path.join(iosApp, "App.xcodeproj", "project.pbxproj")
  let pbx = fs.readFileSync(pbxPath, "utf8")
  const swiftFiles = [
    { name: "LedgerNativeBridge.swift", bf: "AA100001302683A8004C1ED7", fr: "AA100002302683A8004C1ED7" },
    { name: "LedgerBentoWidget.swift", bf: "AA100003302683A8004C1ED7", fr: "AA100004302683A8004C1ED7" },
    { name: "LedgerViewController.swift", bf: "AA100005302683A8004C1ED7", fr: "AA100006302683A8004C1ED7" },
  ]
  for (const f of swiftFiles) {
    if (pbx.includes(f.name)) continue
    pbx = pbx.replace(
      "/* End PBXBuildFile section */",
      `\t\t${f.bf} /* ${f.name} in Sources */ = {isa = PBXBuildFile; fileRef = ${f.fr} /* ${f.name} */; };\n/* End PBXBuildFile section */`,
    )
    pbx = pbx.replace(
      "/* End PBXFileReference section */",
      `\t\t${f.fr} /* ${f.name} */ = {isa = PBXFileReference; lastKnownFileType = sourcecode.swift; path = ${f.name}; sourceTree = "<group>"; };\n/* End PBXFileReference section */`,
    )
    pbx = pbx.replace(
      "\t\t\t\t9575E848302683D5004C1ED7 /* SceneDelegate.swift */,",
      `\t\t\t\t9575E848302683D5004C1ED7 /* SceneDelegate.swift */,\n\t\t\t\t${f.fr} /* ${f.name} */,`,
    )
    pbx = pbx.replace(
      "\t\t\t\t9575E849302683D7004C1ED7 /* SceneDelegate.swift in Sources */,",
      `\t\t\t\t9575E849302683D7004C1ED7 /* SceneDelegate.swift in Sources */,\n\t\t\t\t${f.bf} /* ${f.name} in Sources */,`,
    )
  }
  fs.writeFileSync(pbxPath, pbx)

  // Patch Info.plist with ATS local networking, privacy strings, and skyledger URL scheme.
  const plistPath = path.join(appSrc, "Info.plist")
  let plist = fs.readFileSync(plistPath, "utf8")
  if (!plist.includes("NSAppTransportSecurity")) {
    const entries = `	<key>NSAppTransportSecurity</key>
	<dict>
		<key>NSAllowsLocalNetworking</key>
		<true/>
	</dict>
	<key>NSFaceIDUsageDescription</key>
	<string>使用 Face ID 快速解锁 sky账本</string>
	<key>NSCameraUsageDescription</key>
	<string>拍摄小票或扫描商品条码</string>
	<key>NSPhotoLibraryUsageDescription</key>
	<string>从相册选择小票或支付截图进行识别</string>
	<key>CFBundleURLTypes</key>
	<array>
		<dict>
			<key>CFBundleURLName</key>
			<string>com.skyapp.skyledger</string>
			<key>CFBundleURLSchemes</key>
			<array>
				<string>skyledger</string>
			</array>
		</dict>
	</array>`
    plist = plist.replace("</dict>\n</plist>", `${entries}\n</dict>\n</plist>`)
    fs.writeFileSync(plistPath, plist)
  }
  console.log("[prepare-mobile] iOS native integration applied.")
}

ensurePlatform("android")
ensurePlatform("ios")
runCap(["sync"])
configureAndroid()
configureIOS()
console.log("[prepare-mobile] Done.")
