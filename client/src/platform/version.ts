export const APP_VERSION: string =
  typeof __APP_VERSION__ !== "undefined" && __APP_VERSION__ ? __APP_VERSION__ : "2.2.0"

export const BUILD_TIME: string =
  typeof __BUILD_TIME__ !== "undefined" ? __BUILD_TIME__ : ""

function parseMajorMinor(raw?: string): [number, number] | null {
  if (!raw) return null
  const cleaned = raw.trim().replace(/^v/i, "").split(/[-+]/)[0]
  const parts = cleaned.split(".")
  if (parts.length < 2) return null
  const major = Number(parts[0])
  const minor = Number(parts[1])
  if (!Number.isInteger(major) || !Number.isInteger(minor) || major < 0 || minor < 0) return null
  return [major, minor]
}

export function isVersionMismatch(clientVer?: string, serverVer?: string): boolean {
  const c = parseMajorMinor(clientVer)
  const s = parseMajorMinor(serverVer)
  if (!c || !s) return false
  return c[0] !== s[0] || c[1] !== s[1]
}
