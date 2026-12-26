import fs from "node:fs"
import path from "node:path"
import { readMobileVersion } from "./mobile-version.mjs"
import { createRequire } from "node:module"
import { configureTargets, shareControllerSource, shareStoreSource, unquote, widgetSource } from "./ios-project.mjs"

// Use the same parsers as the installed Capacitor CLI, including under pnpm.
const requireClient = createRequire(new URL("../client/package.json", import.meta.url))
const requireCap = createRequire(requireClient.resolve("@capacitor/cli/package.json"))
const xcode = requireCap("xcode")
const plist = requireCap("plist")

const appGroup = "group.com.skyapp.skyledger"
const usage = {
  NSLocalNetworkUsageDescription: "连接你在局域网中配置的账本服务器，同步账本和附件。",
  NSFaceIDUsageDescription: "使用 Face ID 快速解锁 sky账本",
  NSCameraUsageDescription: "拍摄小票或扫描商品条码",
  NSPhotoLibraryUsageDescription: "从相册选择小票或支付截图进行识别",
}

function configurePrivacy(info) {
  const ats = info.NSAppTransportSecurity ??= {}
  ats.NSAllowsLocalNetworking ??= true
  for (const [key, description] of Object.entries(usage)) {
    if (!info[key]?.trim()) info[key] = description
  }
  const types = info.CFBundleURLTypes ??= []
  if (!types.some((type) => type.CFBundleURLSchemes?.includes("skyledger"))) {
    types.push({ CFBundleURLName: "com.skyapp.skyledger", CFBundleURLSchemes: ["skyledger"] })
  }
}

function configureExtension(settings, app, versionInfo, suffix, minTarget) {
  const bundle = unquote(app.PRODUCT_BUNDLE_IDENTIFIER)
  if (!bundle) throw Error("Set PRODUCT_BUNDLE_IDENTIFIER on the iOS app before preparing its extension.")
  const existing = unquote(settings.PRODUCT_BUNDLE_IDENTIFIER)
  const validPrefix = existing.startsWith(bundle + ".")
  if (!existing || existing === bundle || (existing.endsWith("." + suffix) && !validPrefix)) {
    settings.PRODUCT_BUNDLE_IDENTIFIER = JSON.stringify(bundle + "." + suffix)
  } else if (!validPrefix && !existing.includes("$") && !bundle.includes("$")) {
    throw Error(`The existing ${suffix} Bundle ID must be prefixed with the application Bundle ID.`)
  }
  for (const key of ["DEVELOPMENT_TEAM", "CODE_SIGN_STYLE", "SWIFT_VERSION", "TARGETED_DEVICE_FAMILY"]) {
    if (app[key]) settings[key] ??= app[key]
  }
  settings.MARKETING_VERSION = app.MARKETING_VERSION ?? settings.MARKETING_VERSION ?? versionInfo.version
  settings.CURRENT_PROJECT_VERSION = app.CURRENT_PROJECT_VERSION ?? settings.CURRENT_PROJECT_VERSION ?? versionInfo.versionCode
  settings.PRODUCT_NAME ??= '"$(TARGET_NAME)"'
  settings.LD_RUNPATH_SEARCH_PATHS ??= ['"$(inherited)"', '"@executable_path/Frameworks"', '"@executable_path/../../Frameworks"']
  settings.APPLICATION_EXTENSION_API_ONLY = "YES"
  settings.SKIP_INSTALL = "YES"
  const minimum = unquote(settings.IPHONEOS_DEPLOYMENT_TARGET)
  if (!minimum || parseFloat(minimum) < minTarget) {
    const appMinimum = unquote(app.IPHONEOS_DEPLOYMENT_TARGET)
    settings.IPHONEOS_DEPLOYMENT_TARGET = parseFloat(appMinimum) >= minTarget ? app.IPHONEOS_DEPLOYMENT_TARGET : `${minTarget}.0`
  }
}

function configureWidget(settings, app, versionInfo) {
  // Only the widget extension uses SwiftUI's iOS 17 widget container background.
  configureExtension(settings, app, versionInfo, "LedgerWidgets", 17)
  const conditions = settings.SWIFT_ACTIVE_COMPILATION_CONDITIONS
  const values = [conditions ?? []].flat().flatMap((item) => unquote(item).split(/\s+/)).filter(Boolean)
  if (!values.includes("LEDGER_WIDGET")) {
    if (!values.length) values.push("$(inherited)")
    settings.SWIFT_ACTIVE_COMPILATION_CONDITIONS = JSON.stringify([...values, "LEDGER_WIDGET"].join(" "))
  }
}

const controller = `import Capacitor

final class LedgerViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(LedgerNativeBridge())
    }
}
`

export function configureIOS(clientDir, nativeDir) {
  const versionInfo = readMobileVersion(path.resolve(nativeDir, ".."))
  const root = path.resolve(clientDir, "ios/App")
  const plugins = path.join(nativeDir, "ios/Plugins")
  const widgets = path.join(nativeDir, "ios/LedgerWidgets")
  const shareDir = path.join(nativeDir, "ios/LedgerShareExtension")
  const swift = fs.readdirSync(plugins).filter((file) => file.endsWith(".swift")).sort()
  const pbx = path.join(root, "App.xcodeproj/project.pbxproj")
  const project = xcode.project(pbx).parseSync()
  const { host, widget, share, appConfigs, widgetConfigs, shareConfigs, projectConfigs } = configureTargets(
    project, [...swift, "LedgerViewController.swift", widgetSource, shareStoreSource],
  )
  const planned = new Map()
  const read = (file) => fs.readFileSync(file, "utf8")
  const widgetInfo = plist.parse(read(path.join(widgets, "Info.plist")))
  const shareInfo = plist.parse(read(path.join(shareDir, "Info.plist")))

  // Resolve only files inside this Xcode project. Validate all paths and
  // plist merges before writing anything, including per-configuration files.
  function editPlist(input, target, config, update, optional = false) {
    const relative = unquote(input).replace(/\$\{(\w+)\}/g, "$($1)").replace(/^\$\((SRCROOT|PROJECT_DIR)\)\//, "")
      .replaceAll("$(TARGET_NAME)", unquote(target.name)).replaceAll("$(CONFIGURATION)", unquote(config.name))
    const file = path.resolve(root, relative)
    if (relative.includes("$") || !file.startsWith(root + path.sep)) {
      throw Error("Unsupported iOS plist path: " + input)
    }
    const raw = planned.get(file) ?? (optional && !fs.existsSync(file) ? null : read(file))
    const data = raw == null ? {} : plist.parse(raw)
    const before = plist.build(data)
    update(data)
    const after = plist.build(data)
    if (after !== before) planned.set(file, after + "\n")
  }

  const find = (configs, name) => configs.find((config) => unquote(config.name) === unquote(name))?.buildSettings
  function entitlements(target, config, fallback) {
    const settings = config.buildSettings
    const base = find(projectConfigs, config.name)
    if (!unquote(settings.CODE_SIGN_ENTITLEMENTS)) {
      settings.CODE_SIGN_ENTITLEMENTS = (target === host && base?.CODE_SIGN_ENTITLEMENTS) || fallback
    }
    editPlist(settings.CODE_SIGN_ENTITLEMENTS, target, config, (data) => {
      const groups = data["com.apple.security.application-groups"] ??= []
      if (!groups.includes(appGroup)) groups.push(appGroup)
    }, true)
  }
  const compareSemver = (left, right) => {
    const a = String(left).split(".").map((n) => Number.parseInt(n, 10) || 0)
    const b = String(right).split(".").map((n) => Number.parseInt(n, 10) || 0)
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      const diff = (a[i] ?? 0) - (b[i] ?? 0)
      if (diff !== 0) return diff
    }
    return 0
  }
  for (const config of appConfigs) {
    const settings = config.buildSettings
    const currentMarketing = settings.MARKETING_VERSION == null ? null : unquote(settings.MARKETING_VERSION)
    const upgrading = currentMarketing == null || compareSemver(currentMarketing, versionInfo.version) < 0
    if (upgrading) {
      settings.MARKETING_VERSION = versionInfo.version
    }
    const currentBuild = settings.CURRENT_PROJECT_VERSION == null ? 0 : Number(unquote(settings.CURRENT_PROJECT_VERSION)) || 0
    if (upgrading || currentBuild <= 1) {
      settings.CURRENT_PROJECT_VERSION = Math.max(currentBuild, versionInfo.versionCode)
    }
    entitlements(host, config, "App/App.entitlements")
    const info = config.buildSettings.INFOPLIST_FILE ?? find(projectConfigs, config.name)?.INFOPLIST_FILE
    editPlist(info ?? "App/Info.plist", host, config, configurePrivacy)
  }
  for (const config of widgetConfigs) {
    const app = find(appConfigs, config.name) ?? appConfigs[0].buildSettings
    const settings = config.buildSettings
    configureWidget(settings, { ...find(projectConfigs, config.name), ...app }, versionInfo)
    entitlements(widget, config, "LedgerWidgets/LedgerWidgets.entitlements")
    settings.INFOPLIST_FILE ??= "LedgerWidgets/Info.plist"
    editPlist(settings.INFOPLIST_FILE, widget, config, (info) => {
      const point = info.NSExtension?.NSExtensionPointIdentifier
      if (info.CFBundlePackageType === "APPL" || (point && point !== widgetInfo.NSExtension.NSExtensionPointIdentifier)) {
        throw Error("LedgerWidgets requires a separate WidgetKit Info.plist.")
      }
      for (const [key, value] of Object.entries(widgetInfo)) info[key] ??= value
      info.NSExtension.NSExtensionPointIdentifier = widgetInfo.NSExtension.NSExtensionPointIdentifier
    }, true)
  }
  for (const config of shareConfigs) {
    const app = find(appConfigs, config.name) ?? appConfigs[0].buildSettings
    const settings = config.buildSettings
    configureExtension(settings, { ...find(projectConfigs, config.name), ...app }, versionInfo, "LedgerShareExtension", 16)
    entitlements(share, config, "LedgerShareExtension/LedgerShareExtension.entitlements")
    settings.INFOPLIST_FILE ??= "LedgerShareExtension/Info.plist"
    editPlist(settings.INFOPLIST_FILE, share, config, (info) => {
      const point = info.NSExtension?.NSExtensionPointIdentifier
      if (info.CFBundlePackageType === "APPL" || (point && point !== shareInfo.NSExtension.NSExtensionPointIdentifier)) {
        throw Error("LedgerShareExtension requires a separate Share Extension Info.plist.")
      }
      for (const [key, value] of Object.entries(shareInfo)) {
        if (key !== "NSExtension") info[key] ??= value
      }
      info.NSExtension = {
        ...shareInfo.NSExtension,
        ...info.NSExtension,
        NSExtensionPointIdentifier: shareInfo.NSExtension.NSExtensionPointIdentifier,
      }
    }, true)
  }

  const app = path.join(root, "App")
  for (const file of swift) planned.set(path.join(app, file), read(path.join(plugins, file)))
  planned.set(path.join(app, widgetSource), read(path.join(widgets, widgetSource)))
  planned.set(path.join(app, shareStoreSource), read(path.join(shareDir, shareStoreSource)))
  planned.set(path.join(root, "LedgerShareExtension", shareControllerSource), read(path.join(shareDir, shareControllerSource)))
  const vc = path.join(app, "LedgerViewController.swift")
  if (!fs.existsSync(vc)) planned.set(vc, controller)
  const capView = path.join(app, "CapacitorView.swift")
  const view = read(capView).replace("CAPBridgeViewController()", "LedgerViewController()")
  if (!view.includes("LedgerViewController()")) throw Error("Cannot register LedgerViewController in CapacitorView.swift.")
  planned.set(capView, view)
  planned.set(pbx, project.writeSync())
  for (const [file, contents] of planned) {
    if (fs.existsSync(file) && read(file) === contents) continue
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, contents)
  }
  console.log("[prepare-mobile] iOS native integration applied.")
}
