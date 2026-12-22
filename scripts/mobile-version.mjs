import fs from "node:fs"
import path from "node:path"

export function readMobileVersion(repoRoot) {
  const version = fs.readFileSync(path.join(repoRoot, "VERSION"), "utf8").trim()
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d?)\.(0|[1-9]\d?)$/.test(version)) {
    throw Error("Expected VERSION in MAJOR.MINOR.PATCH format with minor and patch below 100")
  }
  const [major, minor, patch] = version.split(".").map(Number)
  const versionCode = major * 10000 + minor * 100 + patch
  if (!Number.isSafeInteger(versionCode)) throw Error("VERSION exceeds safe integer range")
  return { version, versionCode }
}
