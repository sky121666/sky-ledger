import { isValidAccent } from "./accentTheme"
import { isValidColorTheme } from "./colorTheme"
import { defaultPreferences } from "./utils"
import { bookScope, hasSessionMarker, isBookMember, principalId, server, sessionCurrent } from "@/platform/bookSession"
import type { AuthStatus, Preferences } from "@/types/api"

export { applyThemeDom, prefetchPrimaryRoutes } from "./bootDom"

const PREFS = "sky_prefs_v2"
const AUTH = "sky_auth_v2"
const LAST_USER = "sky_last_user_v2"
function scoped(key: string) {
  if (!server() && !hasSessionMarker()) return key
  return key + ":" + bookScope(server(), key === AUTH ? "auth" : principalId())
}
const lastUser = () => server() ? LAST_USER + ":" + server() : LAST_USER

const widgets = new Set([
  "savings_goals",
  "monthly_flow", "budget", "spending", "recent", "net_worth", "accounts", "inventory_alerts", "liabilities_due",
])

function preferences(value: Preferences): Preferences | undefined {
  const {
    theme,
    accent,
    color_theme,
    color_mode,
    brand_mode,
    brand_title,
    brand_icon,
    nav_mode,
    rail_collapsed,
    hide_amounts,
    bento_widgets = [...defaultPreferences.bento_widgets],
    inventory_card_style,
    inventory_bg_opacity,
    pinned_tools = [...defaultPreferences.pinned_tools],
    ai_enabled = true, ai_auto_classify = false, ai_auto_create_category = false, ai_auto_create_rules = false,
  } = value
  const safeIcon = typeof brand_icon === "string" && brand_icon.trim() ? brand_icon : "bento"
  const safeCollapsed = Boolean(rail_collapsed)
  const invStyle = inventory_card_style ?? "ambient"
  const invOpacity = inventory_bg_opacity ?? 20
  if (
    !["stone", "zinc"].includes(theme) ||
    !isValidAccent(accent) ||
    !["light", "dark", "system"].includes(color_mode) ||
    !["both", "icon", "text"].includes(brand_mode) ||
    typeof brand_title !== "string" || !brand_title.trim() ||
    !["top", "rail"].includes(nav_mode) ||
    typeof hide_amounts !== "boolean" ||
    !Array.isArray(bento_widgets) || !bento_widgets.every((id) => widgets.has(id)) ||
    !["ambient", "thumb", "cover"].includes(invStyle) ||
    typeof invOpacity !== "number" || !Number.isInteger(invOpacity) || invOpacity < 8 || invOpacity > 34 ||
    !Array.isArray(pinned_tools) || pinned_tools.length > 8 ||
    !pinned_tools.every((k) => typeof k === "string" && k.length > 0 && k.length <= 24) ||
    new Set(pinned_tools).size !== pinned_tools.length ||
    typeof ai_enabled !== "boolean" || typeof ai_auto_classify !== "boolean" || typeof ai_auto_create_category !== "boolean" || typeof ai_auto_create_rules !== "boolean"
  ) return
  const safeColorTheme = color_theme == null ? undefined : (isValidColorTheme(color_theme) ? color_theme : undefined)
  if (color_theme != null && !safeColorTheme) return
  return {
    theme,
    accent,
    ...(safeColorTheme ? { color_theme: safeColorTheme } : {}),
    color_mode,
    brand_mode,
    brand_title,
    brand_icon: safeIcon,
    nav_mode,
    rail_collapsed: safeCollapsed,
    hide_amounts,
    bento_widgets,
    inventory_card_style: invStyle,
    inventory_bg_opacity: invOpacity,
    pinned_tools,
    ai_enabled, ai_auto_classify, ai_auto_create_category, ai_auto_create_rules,
  }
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

const HIDE_OVERRIDE = "sky_hide_override_v1"

export function readHideOverride(): boolean {
  return !isBookMember() && sessionCurrent() && read<boolean>(scoped(HIDE_OVERRIDE), (value) => value === true) === true
}

export function writeHideOverride(enabled: boolean): void {
  if (isBookMember() || !sessionCurrent()) return
  try {
    const key = scoped(HIDE_OVERRIDE)
    if (enabled) localStorage.setItem(key, "true")
    else localStorage.removeItem(key)
  } catch {
    // 私密浏览模式可能禁止本地存储。
  }
}

export function readBootPrefs(): Preferences | undefined {
  return isBookMember() || !sessionCurrent() ? undefined : read(scoped(PREFS), preferences)
}

export function writeBootPrefs(prefs: Preferences): void {
  if (!isBookMember() && sessionCurrent()) write(scoped(PREFS), prefs, preferences)
}

export function readLastUsername(): string {
  try {
    const trimmed = (localStorage.getItem(lastUser()) ?? "").trim()
    return trimmed.length >= 1 && trimmed.length <= 32 ? trimmed : ""
  } catch {
    return ""
  }
}

export function writeLastUsername(username: string): void {
  try {
    const trimmed = username.trim()
    if (!trimmed) localStorage.removeItem(lastUser())
    else if (trimmed.length <= 32) localStorage.setItem(lastUser(), trimmed)
  } catch {
    // Storage can be unavailable in private browsing.
  }
}

export function readBootAuth(): AuthStatus | undefined {
  if (isBookMember() || !sessionCurrent()) return
  const cached = read(scoped(AUTH), auth)
  if (cached?.authenticated && hasSessionMarker() && cached.user?.id !== principalId()) return
  return cached
}

export function writeBootAuth(status: AuthStatus): void {
  if (isBookMember() || !sessionCurrent()) return
  if (status.authenticated && hasSessionMarker() && status.user?.id !== principalId()) return
  write(scoped(AUTH), status, auth)
  if (status.authenticated && status.user?.username) {
    writeLastUsername(status.user.username)
  }
}

export function clearBootSession(): void {
  try {
    localStorage.removeItem(scoped("sky_pending_prefs_v1"))
  } catch {
    // Storage can be unavailable in private browsing.
  }
  writeBootAuth({ initialized: true, authenticated: false, user: null })
}

export function readBrandIcon(): string {
  return readBootPrefs()?.brand_icon || "bento"
}
