import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"

const script = fileURLToPath(new URL("./check-signing.mjs", import.meta.url))
function run(platform, env, expected) {
  const result = spawnSync(process.execPath, [script, platform], { env, encoding: "utf8" })
  assert.equal(result.status, expected)
  assert.doesNotMatch(result.stdout + result.stderr, /fixture-private|fixture-input/)
}

test("manual preflight rejects missing inputs and unsupported targets", () => {
  run("all", {}, 1)
  run("fixture-private", {}, 2)
})

test("Android preflight checks file metadata and hides paths and values", (t) => {
  const file = fixtures(t)
  const env = {
    ANDROID_KEYSTORE_PATH: file("store"), ANDROID_KEY_ALIAS: "fixture-private",
    ANDROID_KEYSTORE_PASSWORD: "fixture-private", ANDROID_KEY_PASSWORD: "fixture-private",
  }
  run("android", env, 0)
  run("android", { ...env, ANDROID_KEYSTORE_PATH: script }, 1)
  run("android", { ...env, ANDROID_KEYSTORE_PATH: env.ANDROID_KEYSTORE_PATH + ".missing" }, 1)
  run("android", { ...env, ANDROID_KEY_PASSWORD: "" }, 1)
})

test("iOS preflight requires separate app and extension inputs", (t) => {
  const file = fixtures(t)
  const env = {
    DEVELOPMENT_TEAM: "fixture-private", IOS_APP_PROFILE_PATH: file("app"),
    IOS_WIDGET_PROFILE_PATH: file("widget"), IOS_SHARE_PROFILE_PATH: file("share"),
    IOS_EXPORT_OPTIONS_PLIST: file("options"),
  }
  run("ios", env, 0)
  run("ios", { ...env, IOS_SHARE_PROFILE_PATH: "" }, 1)
  run("ios", { ...env, IOS_WIDGET_PROFILE_PATH: env.IOS_APP_PROFILE_PATH }, 1)
  run("ios", { ...env, IOS_SHARE_PROFILE_PATH: env.IOS_APP_PROFILE_PATH }, 1)
  run("ios", { ...env, IOS_SHARE_PROFILE_PATH: env.IOS_WIDGET_PROFILE_PATH }, 1)
})

function fixtures(t) {
  const root = mkdtempSync(join(tmpdir(), "fixture-input-"))
  t.after(() => rmSync(root, { force: true, recursive: true }))
  return (name) => {
    const file = join(root, name + ".txt")
    writeFileSync(file, "plain text for metadata tests")
    return file
  }
}
