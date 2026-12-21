import type { QueryClient } from "@tanstack/react-query"
import { api } from "@/platform/bridge"
import type { AuthStatus, Preferences } from "@/types/api"

const PREFS = "sky_prefs_v2"
const AUTH = "sky_auth_v2"
const LAST_USER = "sky_last_user_v2"
const widgets = new Set([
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
    bento_widgets,
    inventory_card_style,
    inventory_bg_opacity,
  } = value
  const safeIcon = typeof brand_icon === "string" && brand_icon.trim() ? brand_icon : "bento"
  const safeCollapsed = Boolean(rail_collapsed)
  const invStyle = inventory_card_style ?? "ambient"
  const invOpacity = inventory_bg_opacity ?? 20
  if (
    !["stone", "zinc"].includes(theme) ||
    !["emerald", "indigo", "mono"].includes(accent) ||
    !["light", "dark", "system"].includes(color_mode) ||
    !["both", "icon", "text"].includes(brand_mode) ||
    typeof brand_title !== "string" || !brand_title.trim() ||
    !["top", "rail"].includes(nav_mode) ||
    typeof hide_amounts !== "boolean" ||
    !Array.isArray(bento_widgets) || !bento_widgets.every((id) => widgets.has(id)) ||
    !["ambient", "thumb", "cover"].includes(invStyle) ||
    typeof invOpacity !== "number" || !Number.isInteger(invOpacity) || invOpacity < 8 || invOpacity > 34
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

export function readBootPrefs(): Preferences | undefined {
  return read(PREFS, preferences)
}

export function writeBootPrefs(prefs: Preferences): void {
  write(PREFS, prefs, preferences)
}

export function readLastUsername(): string {
  try {
    const trimmed = (localStorage.getItem(LAST_USER) ?? "").trim()
    return trimmed.length >= 1 && trimmed.length <= 32 ? trimmed : ""
  } catch {
    return ""
  }
}

export function writeLastUsername(username: string): void {
  try {
    const trimmed = username.trim()
    if (!trimmed) localStorage.removeItem(LAST_USER)
    else if (trimmed.length <= 32) localStorage.setItem(LAST_USER, trimmed)
  } catch {
    // Storage can be unavailable in private browsing.
  }
}

export function readBootAuth(): AuthStatus | undefined {
  return read(AUTH, auth)
}

export function writeBootAuth(status: AuthStatus): void {
  write(AUTH, status, auth)
  if (status.authenticated && status.user?.username) {
    writeLastUsername(status.user.username)
  }
}

export function clearBootSession(): void {
  writeBootAuth({ initialized: true, authenticated: false, user: null })
}

export function readBrandIcon(): string {
  return readBootPrefs()?.brand_icon || "bento"
}

let switchRaf = 0
let defaultFaviconHref = ""

export function applyThemeDom(opts: { theme?: string; accent?: string; dark: boolean; title?: string; icon?: string }): void {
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
  if (opts.title) document.title = opts.title
  if (opts.icon !== undefined) {
    const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]')
    if (link) {
      if (!defaultFaviconHref) defaultFaviconHref = link.href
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
      if (cancelled) return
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
