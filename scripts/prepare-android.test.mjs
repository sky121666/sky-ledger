import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"
import { after, before, test } from "node:test"
import config from "../client/capacitor.config.ts"
import { configureAndroid } from "./prepare-android.mjs"

const root = path.resolve(import.meta.dirname, "..")
const client = path.join(root, "client")
const { JSDOM } = createRequire(path.join(client, "package.json"))("jsdom")
const xml = file => new JSDOM(read(file), { contentType: "text/xml" }).window.document
let temp
const read = file => fs.readFileSync(path.join(temp, "android/app/src/main", file), "utf8")
const java = "java/com/skyapp/skyledger"

before(() => {
  fs.mkdirSync(path.join(root, "dist"), { recursive: true })
  temp = fs.mkdtempSync(path.join(root, "dist/android-config."))
  fs.mkdirSync(path.join(temp, "dist"))
  fs.writeFileSync(path.join(temp, "dist/index.html"), "<!doctype html>")
  for (const file of ["package.json", "capacitor.config.ts"]) {
    fs.copyFileSync(path.join(client, file), path.join(temp, file))
  }
  fs.symlinkSync(path.join(client, "node_modules"), path.join(temp, "node_modules"), "dir")
  execFileSync(process.execPath, ["node_modules/@capacitor/cli/bin/capacitor", "add", "android"], { cwd: temp })
  configureAndroid(temp, path.join(root, "native"))
})

after(() => {
  if (temp) fs.rmSync(temp, { recursive: true, force: true })
})

test("Capacitor suppresses bridge payload logs on both platforms even in debug builds", () => {
  for (const platform of ["android", "ios"]) {
    assert.equal(config[platform]?.loggingBehavior ?? config.loggingBehavior, "none", platform)
  }
  assert.equal(JSON.parse(read("assets/capacitor.config.json")).loggingBehavior, "none")
})

test("both legacy and Android 12+ backup modes exclude private ledger state", () => {
  const app = xml("AndroidManifest.xml").querySelector("application")
  const rules = name => {
    const ref = app.getAttribute("android:" + name)
    assert.match(ref, /^@xml\/\w+$/)
    return xml("res/" + ref.slice(1) + ".xml")
  }
  const legacy = rules("fullBackupContent")
  const modern = rules("dataExtractionRules")
  for (const mode of [legacy.querySelector("full-backup-content"),
      modern.querySelector("data-extraction-rules > cloud-backup"),
      modern.querySelector("data-extraction-rules > device-transfer")]) {
    assert.ok(mode)
    for (const pref of ["ledger_pending_v2", "ledger_widget_v2"]) {
      assert.ok(mode.querySelector(`exclude[domain="sharedpref"][path="${pref}.xml"]`))
    }
    assert.ok(mode.querySelector('exclude[domain="root"][path="app_webview"]'))
  }
})

test("LAN permission matches target SDK without unrelated nearby or storage permissions", () => {
  const gradle = fs.readFileSync(path.join(temp, "android/variables.gradle"), "utf8")
  const target = Number(gradle.match(/targetSdkVersion\s*=\s*(\d+)/)?.[1])
  assert.ok(target >= 37)
  const permissions = [...xml("AndroidManifest.xml").querySelectorAll("uses-permission")]
    .map(element => element.getAttribute("android:name")).sort()
  assert.deepEqual(permissions, ["ACCESS_LOCAL_NETWORK", "CAMERA", "INTERNET", "USE_BIOMETRIC"].map(p => "android.permission." + p))
  const hosts = [...xml("AndroidManifest.xml").querySelectorAll("intent-filter > data")]
    .filter(element => element.getAttribute("android:scheme") === "skyledger")
    .map(element => element.getAttribute("android:host")).sort()
  assert.deepEqual(hosts, ["ai-quick-entry", "pair", "quick-add"])
  assert.ok(xml("res/xml/network_security_config.xml").querySelector('base-config[cleartextTrafficPermitted="true"]'))
})

test("the WebView drawing policy runs once before Capacitor inflates the WebView", () => {
  const main = read(java + "/MainActivity.java")
  const prepare = "com.skyapp.skyledger.bridge.LedgerNativePlugin.prepareWebView();"
  assert.equal(main.split(prepare).length - 1, 1)
  assert.ok(main.indexOf(prepare) < main.indexOf("super.onCreate(savedInstanceState);"))
})

test("reapplying Android integration preserves the renderer, plugin registration and manifest", () => {
  const files = ["res/values/styles.xml", "res/values-night/ledger_colors.xml", "AndroidManifest.xml", "../../build.gradle", java + "/MainActivity.java"]
  const snapshot = () => files.map(read)
  const initial = snapshot()
  configureAndroid(temp, path.join(root, "native"))
  assert.deepEqual(snapshot(), initial)
  const main = read(java + "/MainActivity.java")
  for (const plugin of ["bridge.LedgerNativePlugin", "platform.LedgerAndroidPlugin"]) {
    const line = `registerPlugin(com.skyapp.skyledger.${plugin}.class);`
    assert.equal(main.split(line).length, 2)
    assert.ok(main.indexOf(line) < main.indexOf("super.onCreate("))
  }
  assert.match(main, /EdgeToEdge.enable\(this\)/)
  assert.equal(read(java + "/bridge/WebViewRendering.kt"),
    fs.readFileSync(path.join(root, "native/android/bridge/WebViewRendering.kt"), "utf8"))
  assert.ok(read(java + "/platform/LedgerAndroidPlugin.kt"))
})

test("Capacitor leaves insets to LedgerAndroid and uses DayNight launch backgrounds", () => {
  assert.equal(config.plugins.SystemBars.insetsHandling, "disable")
  assert.equal(JSON.parse(read("assets/capacitor.config.json")).plugins.SystemBars.insetsHandling, "disable")
  const styles = xml("res/values/styles.xml")
  assert.equal(styles.querySelector('style[name="AppTheme"]').getAttribute("parent"), "Theme.AppCompat.DayNight.NoActionBar")
  const check = (suffix, key, value) => {
    const items = styles.querySelectorAll(`style[name="AppTheme.${suffix}"] > item[name="${key}"]`)
    assert.deepEqual([...items].map(item => item.textContent), [value])
  }
  for (const suffix of ["NoActionBar", "NoActionBarLaunch"]) {
    check(suffix, "android:windowBackground", "@color/ledger_launch_bg")
  }
  check("NoActionBar", "android:windowLayoutInDisplayCutoutMode", "shortEdges")
  check("NoActionBarLaunch", "windowSplashScreenBackground", "@color/ledger_launch_bg")
})

test("launcher and widget resources resolve in both day and night palettes", () => {
  const keys = ["ledger_launch_bg", "widget_bg", "widget_surface", "widget_ink", "widget_muted", "widget_accent", "widget_on_accent"]
  for (const [folder, expected] of [
    ["values", ["#f5f6f8", "#F7F7F5", "#FFFFFF", "#141413", "#57534E", "#059669", "#FFFFFF"]],
    ["values-night", ["#0c0f14", "#09090B", "#121215", "#FAFAFA", "#D4D4D8", "#34D399", "#09090B"]],
  ]) {
    const palette = xml(`res/${folder}/ledger_colors.xml`)
    assert.deepEqual(keys.map(key => palette.querySelector(`color[name="${key}"]`).textContent), expected)
  }
  const widget = read("res/drawable/widget_bento_bg.xml") + read("res/layout/widget_ledger_bento.xml")
  for (const key of keys.slice(1)) assert.ok(widget.includes(`"@color/${key}"`))
})

test("native system bar backgrounds use the current Stone and Zinc light and dark colors", () => {
  const palette = xml("res/values/ledger_colors.xml")
  const css = fs.readFileSync(path.join(client, "src/style.css"), "utf8")
  for (const theme of ["stone", "zinc"]) {
    for (const mode of ["light", "dark"]) {
      const selector = ":root" + (mode === "dark" ? '[data-dark="true"]' : "") + (theme === "zinc" ? '[data-theme="zinc"]' : "")
      const color = palette.querySelector(`color[name="ledger_${theme}_${mode}"]`).textContent
      assert.equal(css.split(selector + " {")[1].split("}")[0].match(/--bg:\s*(#[\da-f]+)/i)[1], color)
    }
  }
})

test("Android uses VERSION and preserves a higher manual build number", () => {
  const expectedVersion = fs.readFileSync(path.join(root, "VERSION"), "utf8").trim()
  const [major, minor, patch] = expectedVersion.split(".").map(Number)
  const expectedCode = major * 10000 + minor * 100 + patch
  const file = path.join(temp, "android/app/build.gradle")
  const original = fs.readFileSync(file, "utf8")
  assert.match(original, new RegExp(`^\\s*versionName "${expectedVersion.replaceAll(".", "\\.")}"$`, "m"))
  assert.match(original, new RegExp(`^\\s*versionCode ${expectedCode}$`, "m"))
  const manual = original.replace(`versionCode ${expectedCode}`, `versionCode ${expectedCode + 5}`)
  fs.writeFileSync(file, manual)
  configureAndroid(temp, path.join(root, "native"))
  assert.equal(fs.readFileSync(file, "utf8"), manual)
})
