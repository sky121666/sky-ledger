// Optional manual release preflight. Never open key stores, profiles, or .env.
import { accessSync, constants, realpathSync, statSync } from "node:fs"
import { isAbsolute, relative, sep } from "node:path"
import { fileURLToPath } from "node:url"

const repo = realpathSync(fileURLToPath(new URL("../", import.meta.url)))
const target = process.argv[2] ?? "all"
if (!["android", "ios", "all"].includes(target) || process.argv.length > 3) {
  console.error("用法  node native/check-signing.mjs [android|ios|all]")
  process.exit(2)
}

function check(label, ready) {
  console.log(ready ? "具备" : "缺失或不可用", label)
  if (!ready) process.exitCode = 1
}

function externalFile(key) {
  const input = process.env[key]
  if (!input || !isAbsolute(input)) return
  try {
    const file = realpathSync(input)
    const info = statSync(file)
    if (!relative(repo, file).startsWith(".." + sep) || !info.isFile() || !info.size) return
    accessSync(file, constants.R_OK)
    return info
  } catch {
    // Filesystem errors can include the private path.
  }
}

if (target !== "ios") {
  check("ANDROID_KEYSTORE_PATH", externalFile("ANDROID_KEYSTORE_PATH"))
  for (const key of ["ANDROID_KEY_ALIAS", "ANDROID_KEYSTORE_PASSWORD", "ANDROID_KEY_PASSWORD"]) {
    check(key, Boolean(process.env[key]))
  }
}
function sameFile(a, b) {
  return a.dev === b.dev && a.ino === b.ino
}

if (target !== "android") {
  check("DEVELOPMENT_TEAM", Boolean(process.env.DEVELOPMENT_TEAM))
  const app = externalFile("IOS_APP_PROFILE_PATH")
  const widget = externalFile("IOS_WIDGET_PROFILE_PATH")
  const share = externalFile("IOS_SHARE_PROFILE_PATH")
  check("IOS_APP_PROFILE_PATH", app)
  check("IOS_WIDGET_PROFILE_PATH", widget)
  check("IOS_SHARE_PROFILE_PATH", share)
  if (app && widget && share) {
    check(
      "主应用和扩展使用独立文件",
      !sameFile(app, widget) && !sameFile(app, share) && !sameFile(widget, share),
    )
  }
  check("IOS_EXPORT_OPTIONS_PLIST", externalFile("IOS_EXPORT_OPTIONS_PLIST"))
}
console.log("仅检查手动签名输入是否具备，未验证签名、授权或发布资格。")
