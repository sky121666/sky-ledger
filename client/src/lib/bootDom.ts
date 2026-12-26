import type { QueryClient } from "@tanstack/react-query"
import { api } from "@/platform/bridge"
import { syncNativeAppearance } from "@/platform/appearance"
import { isBookMember, sessionCurrent, sessionVersion } from "@/platform/bookSession"
import type { ColorTheme, Preferences } from "@/types/api"
import { applyColorThemeVars } from "./colorTheme"

let switchRaf = 0
let defaultFaviconHref = ""
const defaultFavicon = "data:image/svg+xml," + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect x="2" y="2" width="20" height="20" rx="6" fill="#1c1917"/>' +
  '<rect x="5.5" y="5.75" width="13" height="12.5" rx="3.75" stroke="#fff" stroke-width="1.5" fill="none"/>' +
  '<path d="M10.25 5.75v12.5M10.25 12h8.25" stroke="#fff" stroke-width="1.5"/><circle cx="14.4" cy="8.9" r="1.05" fill="#34d399"/></svg>',
)

export function applyThemeDom(opts: { mode?: Preferences["color_mode"]; theme?: string; accent?: string; colorTheme?: ColorTheme | null; dark: boolean; title?: string; icon?: string }): void {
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
  applyColorThemeVars(root, opts.colorTheme, nextAccent, opts.dark)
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
