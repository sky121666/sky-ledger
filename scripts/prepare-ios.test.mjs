import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import { createRequire } from "node:module"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { configureIOS } from "./prepare-ios.mjs"

const cli = createRequire(new URL("../client/package.json", import.meta.url)).resolve("@capacitor/cli/package.json")
const plist = createRequire(cli)("plist")
const xcode = createRequire(cli)("xcode")
const native = fileURLToPath(new URL("../native", import.meta.url))
const expectedVersion = fs.readFileSync(new URL("../VERSION", import.meta.url), "utf8").trim()
const [vMajor, vMinor, vPatch] = expectedVersion.split(".").map(Number)
const expectedBuild = vMajor * 10000 + vMinor * 100 + vPatch
const group = "group.com.skyapp.skyledger"
const groupsKey = "com.apple.security.application-groups"
const value = (setting) => String(setting).replaceAll('"', "")

function fixture(t) {
  const client = fs.mkdtempSync(path.join(os.tmpdir(), "ledger-ios-"))
  t.after(() => fs.rmSync(client, { recursive: true, force: true }))
  fs.mkdirSync(path.join(client, "ios"))
  const archive = path.join(path.dirname(cli), "assets/ios-spm-template.tar.gz")
  execFileSync("tar", ["-xzf", archive, "-C", path.join(client, "ios")])
  const root = path.join(client, "ios/App")
  const read = (file) => fs.readFileSync(path.join(root, file), "utf8")
  const write = (file, data) => fs.writeFileSync(path.join(root, file), data)
  const pbx = "App.xcodeproj/project.pbxproj"
  write(pbx, read(pbx).replaceAll("com.getcapacitor.App", "com.skyapp.skyledger"))
  function project() {
    const parsed = xcode.project(path.join(root, pbx)).parseSync()
    const { objects, rootObject } = parsed.hash.project
    const targets = objects.PBXProject[rootObject].targets.map(({ value }) => objects.PBXNativeTarget[value])
    const configs = (target) => objects.XCConfigurationList[target.buildConfigurationList]
      .buildConfigurations.map(({ value }) => objects.XCBuildConfiguration[value])
    const phases = (target, type) => target.buildPhases.map(({ value }) => objects[type]?.[value]).filter(Boolean)
    const files = (phase) => phase.files.map((ref) => {
      const file = objects.PBXBuildFile[ref.value]
      return value(objects.PBXFileReference[file.fileRef].path)
    })
    return { targets, configs, phases, files, objects, save: () => write(pbx, parsed.writeSync()) }
  }
  const snapshot = () => fs.readdirSync(root, { recursive: true }).sort()
    .filter((name) => fs.statSync(path.join(root, name)).isFile())
    .map((name) => [name, fs.readFileSync(path.join(root, name))])
  return { read, write, project, snapshot, run: () => configureIOS(client, native) }
}

test("Capacitor template produces a single embedded, dependent WidgetKit target on repeated runs", (t) => {
  const f = fixture(t)
  f.run()
  const first = f.snapshot()
  f.run()
  assert.deepEqual(f.snapshot(), first)
  const { targets, configs, phases, files, objects } = f.project()
  assert.deepEqual(targets.map((target) => value(target.name)), ["App", "LedgerWidgets", "LedgerShareExtension"])
  const [app, widget, share] = targets
  const [copy] = phases(app, "PBXCopyFilesBuildPhase")
  assert.equal(copy.dstSubfolderSpec, 13)
  assert.deepEqual(files(copy), ["LedgerWidgets.appex", "LedgerShareExtension.appex"])
  assert.equal(app.dependencies.length, 2)
  assert.deepEqual(
    app.dependencies.map((ref) => objects.PBXNativeTarget[objects.PBXTargetDependency[ref.value].target]),
    [widget, share],
  )
  const sources = files(phases(app, "PBXSourcesBuildPhase")[0])
  for (const file of fs.readdirSync(path.join(native, "ios/Plugins")).filter((name) => name.endsWith(".swift"))) {
    assert.equal(sources.filter((name) => name === file).length, 1)
  }
  assert.ok(sources.includes("LedgerBentoWidget.swift"))
  assert.ok(sources.includes("SharePayloadStore.swift"))
  assert.ok(sources.includes("LedgerViewController.swift"))
  assert.ok(!sources.includes("ShareViewController.swift"))
  assert.match(f.read("App/CapacitorView.swift"), /LedgerViewController\(\)/)
  assert.deepEqual(files(phases(widget, "PBXSourcesBuildPhase")[0]), ["LedgerBentoWidget.swift"])
  assert.deepEqual(files(phases(share, "PBXSourcesBuildPhase")[0]), ["SharePayloadStore.swift", "ShareViewController.swift"])
  for (const target of targets) {
    assert.deepEqual(configs(target).map((config) => config.name), ["Debug", "Release"])
    for (const { buildSettings: settings } of configs(target)) {
      assert.equal(settings.MARKETING_VERSION, expectedVersion)
      assert.equal(settings.CURRENT_PROJECT_VERSION, expectedBuild)
      const isWidget = target === widget
      const isShare = target === share
      assert.equal(settings.IPHONEOS_DEPLOYMENT_TARGET, isWidget ? "17.0" : "16.0")
      const suffix = isWidget ? ".LedgerWidgets" : isShare ? ".LedgerShareExtension" : ""
      assert.equal(value(settings.PRODUCT_BUNDLE_IDENTIFIER), "com.skyapp.skyledger" + suffix)
      assert.equal(value(settings.SWIFT_ACTIVE_COMPILATION_CONDITIONS).includes("LEDGER_WIDGET"), isWidget)
      assert.equal(settings.CODE_SIGNING_ALLOWED, undefined)
      assert.deepEqual(plist.parse(f.read(settings.CODE_SIGN_ENTITLEMENTS))[groupsKey], [group])
      const info = plist.parse(f.read(settings.INFOPLIST_FILE))
      if (isWidget) assert.equal(info.NSExtension.NSExtensionPointIdentifier, "com.apple.widgetkit-extension")
      else if (isShare) {
        assert.equal(info.NSExtension.NSExtensionPointIdentifier, "com.apple.share-services")
        assert.equal(info.NSExtension.NSExtensionPrincipalClass, "$(PRODUCT_MODULE_NAME).ShareViewController")
        assert.equal(info.NSExtension.NSExtensionAttributes.NSExtensionActivationRule.NSExtensionActivationSupportsText, true)
      } else assert.ok(info.NSLocalNetworkUsageDescription)
    }
  }
})

test("preserves host variants, custom signing, privacy keys, URL schemes and other entitlements", (t) => {
  const f = fixture(t)
  const initial = f.project()
  const [debug] = initial.configs(initial.targets[0])
  debug.name = '"Custom Debug"'
  Object.assign(debug.buildSettings, {
    PRODUCT_BUNDLE_IDENTIFIER: "org.test.book", DEVELOPMENT_TEAM: "TEAM123456", CODE_SIGN_STYLE: "Manual",
    CODE_SIGN_ENTITLEMENTS: '"$(SRCROOT)/App/$(CONFIGURATION).entitlements"', PROVISIONING_PROFILE_SPECIFIER: "HostProfile",
    CURRENT_PROJECT_VERSION: 42, MARKETING_VERSION: "3.2", IPHONEOS_DEPLOYMENT_TARGET: "18.0",
  })
  initial.save()
  const other = { [groupsKey]: ["group.other"], "aps-environment": "development" }
  f.write("App/Custom Debug.entitlements", plist.build(other))
  const info = plist.parse(f.read("App/Info.plist"))
  info.NSAppTransportSecurity = { NSAllowsArbitraryLoads: false }
  info.NSCameraUsageDescription = "custom"
  info.CFBundleURLTypes = [{ CFBundleURLSchemes: ["other"] }]
  f.write("App/Info.plist", plist.build(info))
  f.run()
  const { targets, configs } = f.project()
  assert.deepEqual(configs(targets[0])[0].buildSettings, debug.buildSettings)
  const updated = plist.parse(f.read("App/Info.plist"))
  assert.deepEqual(updated.NSAppTransportSecurity, { NSAllowsArbitraryLoads: false, NSAllowsLocalNetworking: true })
  assert.equal(updated.NSCameraUsageDescription, "custom")
  for (const key of ["NSLocalNetworkUsageDescription", "NSFaceIDUsageDescription", "NSPhotoLibraryUsageDescription"]) {
    assert.ok(updated[key], key)
  }
  assert.deepEqual(updated.CFBundleURLTypes.flatMap((type) => type.CFBundleURLSchemes), ["other", "skyledger"])
  assert.deepEqual(plist.parse(f.read("App/Custom Debug.entitlements")), { ...other, [groupsKey]: ["group.other", group] })
  const variant = configs(targets[1])[0]
  assert.equal(value(variant.name), "Custom Debug")
  assert.equal(value(variant.buildSettings.PRODUCT_BUNDLE_IDENTIFIER), "org.test.book.LedgerWidgets")
  assert.equal(variant.buildSettings.DEVELOPMENT_TEAM, "TEAM123456")
  assert.equal(variant.buildSettings.CODE_SIGN_STYLE, "Manual")
  assert.equal(variant.buildSettings.PROVISIONING_PROFILE_SPECIFIER, undefined)
  assert.equal(variant.buildSettings.CURRENT_PROJECT_VERSION, 42)
  assert.equal(variant.buildSettings.MARKETING_VERSION, "3.2")
  const shareVariant = configs(targets[2])[0]
  assert.equal(value(shareVariant.name), "Custom Debug")
  assert.equal(value(shareVariant.buildSettings.PRODUCT_BUNDLE_IDENTIFIER), "org.test.book.LedgerShareExtension")
  assert.equal(shareVariant.buildSettings.DEVELOPMENT_TEAM, "TEAM123456")
  assert.equal(shareVariant.buildSettings.CODE_SIGN_STYLE, "Manual")
  assert.equal(shareVariant.buildSettings.PROVISIONING_PROFILE_SPECIFIER, undefined)
  assert.equal(shareVariant.buildSettings.CURRENT_PROJECT_VERSION, 42)
  assert.equal(shareVariant.buildSettings.MARKETING_VERSION, "3.2")
  assert.equal(shareVariant.buildSettings.IPHONEOS_DEPLOYMENT_TARGET, "18.0")
})

test("adopts a manually named extension, preserving its profile, existing conditions and higher minimum", (t) => {
  const f = fixture(t)
  f.run()
  const project = f.project()
  const widget = project.targets[1]
  widget.name = "MyWidgets"
  const settings = project.configs(widget)[0].buildSettings
  settings.SWIFT_ACTIVE_COMPILATION_CONDITIONS = ["CUSTOM", '"$(inherited)"']
  settings.PROVISIONING_PROFILE_SPECIFIER = "CustomWidgetProfile"
  settings.PRODUCT_BUNDLE_IDENTIFIER = "com.skyapp.skyledger.custom"
  settings.IPHONEOS_DEPLOYMENT_TARGET = "18.1"
  project.save()
  f.run()
  const updated = f.project()
  assert.deepEqual(updated.targets.map((target) => target.name), ["App", "MyWidgets", "LedgerShareExtension"])
  const result = updated.configs(updated.targets[1])[0].buildSettings
  assert.equal(result.PRODUCT_BUNDLE_IDENTIFIER, "com.skyapp.skyledger.custom")
  assert.equal(result.PROVISIONING_PROFILE_SPECIFIER, "CustomWidgetProfile")
  assert.equal(result.IPHONEOS_DEPLOYMENT_TARGET, "18.1")
  assert.equal(value(result.SWIFT_ACTIVE_COMPILATION_CONDITIONS), "CUSTOM $(inherited) LEDGER_WIDGET")
  const first = f.snapshot()
  f.run()
  assert.deepEqual(f.snapshot(), first)
})

test("upgrades older VERSION values in existing iOS projects while keeping extensions in sync", (t) => {
  const f = fixture(t)
  f.run()
  const project = f.project()
  for (const config of project.configs(project.targets[0])) {
    config.buildSettings.MARKETING_VERSION = "2.0.0"
    config.buildSettings.CURRENT_PROJECT_VERSION = 20000
  }
  project.save()
  f.run()
  const updated = f.project()
  for (const target of updated.targets) {
    for (const { buildSettings } of updated.configs(target)) {
      assert.equal(buildSettings.MARKETING_VERSION, expectedVersion)
      assert.equal(buildSettings.CURRENT_PROJECT_VERSION, expectedBuild)
    }
  }
})

test("unsupported entitlement paths leave all original files untouched", (t) => {
  const f = fixture(t)
  const project = f.project()
  project.configs(project.targets[0])[1].buildSettings.CODE_SIGN_ENTITLEMENTS = "../Outside.entitlements"
  project.save()
  const before = f.snapshot()
  assert.throws(f.run, /Unsupported iOS plist path/)
  assert.deepEqual(f.snapshot(), before)
})
