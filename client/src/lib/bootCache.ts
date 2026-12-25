import { applyAccentVars, isValidAccent } from "./accentTheme"
import { defaultPreferences } from "./utils"
import type { QueryClient } from "@tanstack/react-query"
import { api } from "@/platform/bridge"
import { syncNativeAppearance } from "@/platform/appearance"
import { bookScope, hasSessionMarker, isBookMember, principalId, server, sessionCurrent, sessionVersion } from "@/platform/bookSession"
import type { AuthStatus, Preferences } from "@/types/api"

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
  return {
    theme,
    accent,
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

let switchRaf = 0
let defaultFaviconHref = ""
const defaultFavicon = "data:image/svg+xml," + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect x="2" y="2" width="20" height="20" rx="6" fill="#1c1917"/>' +
  '<rect x="5.5" y="5.75" width="13" height="12.5" rx="3.75" stroke="#fff" stroke-width="1.5" fill="none"/>' +
  '<path d="M10.25 5.75v12.5M10.25 12h8.25" stroke="#fff" stroke-width="1.5"/><circle cx="14.4" cy="8.9" r="1.05" fill="#34d399"/></svg>',
)

export function applyThemeDom(opts: { mode?: Preferences["color_mode"]; theme?: string; accent?: string; dark: boolean; title?: string; icon?: string }): void {
  if (typeof document === "undefined") return
  const root = document.documentElement
  const nextTheme = opts.theme ?? root.dataset.theme ?? "stone"
  const nextAccent = opts.accent ?? root.dataset.accent ?? "emerald"
  const nextDark = String(opts.dark)
  const scheme = opts.dark ? "dark" : "light"
  if (root.dataset.theme !== nextTheme || root.dataset.accent !== nextAccent || root.dataset.dark !== nextDark) {
    if (switchRaf && typeof cancelAnimationFrame === "function") cancelAnimationFrame(switchRaf)
    root.dataset.switching = "true"
    root.dataset.theme = nextTheme
    root.dataset.accent = nextAccent
    root.dataset.dark = nextDark
    root.style.colorScheme = scheme
    void root.offsetHeight
    if (typeof requestAnimationFrame === "function") {
      switchRaf = requestAnimationFrame(() => {
        delete root.dataset.switching
        switchRaf = 0
      })
    } else {
      delete root.dataset.switching
      switchRaf = 0
    }
  } else if (!root.style.colorScheme) {
    root.style.colorScheme = scheme
  }
  applyAccentVars(root, nextAccent, opts.dark)
  void syncNativeAppearance({ mode: opts.mode, dark: opts.dark, theme: nextTheme })
  if (opts.title) document.title = opts.title
  if (opts.icon !== undefined) {
    const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]')
    if (link) {
      if (!defaultFaviconHref) defaultFaviconHref = link.href.startsWith("data:image/") && !link.href.startsWith("data:image/svg+xml") ? defaultFavicon : link.href
      if (opts.icon.startsWith("data:image/")) {
        const mime = opts.icon.slice(5, opts.icon.indexOf(";"))
        if (link.href !== opts.icon) {
          link.type = mime
          link.href = opts.icon
        }
      } else if (defaultFaviconHref && link.href !== defaultFaviconHref) {
        link.type = "image/svg+xml"
        link.href = defaultFaviconHref
      }
    }
  }
}

export function prefetchPrimaryRoutes(queryClient: QueryClient, ym: string): () => void {
  const version = sessionVersion()
  const paths = [
    `widgets/bundle?month=${ym}`,
    `transactions?month=${ym}&page=1&page_size=30`,
    "accounts?include_archived=false",
    `analytics/overview?period=month&value=${ym}`,
    `analytics/trend?period=month&value=${ym}`,
    `analytics/categories?period=month&value=${ym}&type=expense`,
    `budgets?month=${ym}`,
    "inventory?tab=all&q=",
    "liabilities/overview",
    "liabilities/plans",
  ]
  let cancelled = false
  let idleId = 0
  let timerId = 0

  const runWaves = async () => {
    const missing = paths.filter((path) => queryClient.getQueryData([path]) === undefined)
    for (let i = 0; i < missing.length; i += 3) {
      if (cancelled || version !== sessionVersion() || !sessionCurrent() || isBookMember()) return
      const batch = missing.slice(i, i + 3)
      await Promise.allSettled(
        batch.map((path) => queryClient.prefetchQuery({ queryKey: [path], queryFn: () => api(path) })),
      )
    }
  }

  if (typeof window !== "undefined" && typeof window.requestIdleCallback === "function") {
    idleId = window.requestIdleCallback(() => void runWaves(), { timeout: 600 })
  } else {
    timerId = globalThis.setTimeout(() => void runWaves(), 450) as unknown as number
  }

  return () => {
    cancelled = true
    if (idleId && typeof window !== "undefined" && typeof window.cancelIdleCallback === "function") {
      window.cancelIdleCallback(idleId)
    }
    if (timerId) globalThis.clearTimeout(timerId)
  }
}
