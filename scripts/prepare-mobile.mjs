import fs from "node:fs"
import path from "node:path"
import { execFileSync } from "node:child_process"
import { configureAndroid } from "./prepare-android.mjs"
import { configureIOS } from "./prepare-ios.mjs"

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

function ensurePlatform(name) {
  if (!fs.existsSync(path.join(clientDir, name))) {
    runCap(["add", name])
  }
}

ensurePlatform("android")
ensurePlatform("ios")
runCap(["sync"])
configureAndroid(clientDir, nativeDir)
configureIOS(clientDir, nativeDir)
console.log("[prepare-mobile] Done.")
