import type { AuthStatus, Preferences } from "@/types/api"

const PREFS = "sky_prefs_v2"
const AUTH = "sky_auth_v2"
const widgets = new Set([
  "monthly_flow", "budget", "spending", "recent", "net_worth", "accounts", "inventory_alerts", "liabilities_due",
])

function preferences(value: Preferences): Preferences | undefined {
  const { theme, accent, color_mode, brand_mode, brand_title, nav_mode, hide_amounts, bento_widgets } = value
  if (
    !["stone", "zinc"].includes(theme) ||
    !["emerald", "indigo", "mono"].includes(accent) ||
    !["light", "dark", "system"].includes(color_mode) ||
    !["both", "icon", "text"].includes(brand_mode) ||
    typeof brand_title !== "string" || !brand_title.trim() ||
    !["top", "rail"].includes(nav_mode) ||
    typeof hide_amounts !== "boolean" ||
    !Array.isArray(bento_widgets) || !bento_widgets.every((id) => widgets.has(id))
  ) return
  return { theme, accent, color_mode, brand_mode, brand_title, nav_mode, hide_amounts, bento_widgets }
}

function auth(value: AuthStatus): AuthStatus | undefined {
  const { initialized, authenticated, user } = value
  if (typeof initialized !== "boolean" || typeof authenticated !== "boolean") return
  if (!authenticated) return user === null ? { initialized, authenticated, user: null } : undefined
  if (!initialized || !user || !Number.isSafeInteger(user.id) || user.id < 1) return
  const { id, username, display_name, created_at } = user
  if ([username, display_name, created_at].some((field) => typeof field !== "string")) return
  return { initialized, authenticated, user: { id, username, display_name, created_at } }
}

function read<T>(key: string, parse: (value: T) => T | undefined): T | undefined {
  try {
    const raw = localStorage.getItem(key)
    return raw ? parse(JSON.parse(raw)) : undefined
  } catch {
    return undefined
  }
}

function write<T>(key: string, value: T, parse: (value: T) => T | undefined): void {
  try {
    const safe = parse(value)
    if (safe) localStorage.setItem(key, JSON.stringify(safe))
  } catch {
    // Storage can be unavailable in private browsing.
  }
}

export function readBootPrefs(): Preferences | undefined {
  return read(PREFS, preferences)
}

export function writeBootPrefs(prefs: Preferences): void {
  write(PREFS, prefs, preferences)
}

export function readBootAuth(): AuthStatus | undefined {
  return read(AUTH, auth)
}

export function writeBootAuth(status: AuthStatus): void {
  write(AUTH, status, auth)
}

export function clearBootSession(): void {
  writeBootAuth({ initialized: true, authenticated: false, user: null })
}
