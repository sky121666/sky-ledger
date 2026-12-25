import { bookScope, hasSessionMarker, isBookMember, principalId, server, sessionCurrent, sessionVersion } from "@/platform/bookSession"
import { api, isOffline } from "@/platform/bridge"
import type { Preferences } from "@/types/api"
import { isValidAccent } from "./accentTheme"
import { writeBootPrefs, writeHideOverride } from "./bootCache"

const PENDING_PREFS = "sky_pending_prefs_v1"
const WIDGETS = new Set([
  "savings_goals",
  "monthly_flow", "budget", "spending", "recent", "net_worth", "accounts", "inventory_alerts", "liabilities_due",
])

let pendingRevision = 0
let flushing: Promise<Preferences | undefined> | null = null

function scopedKey() {
  if (!server() && !hasSessionMarker()) return PENDING_PREFS
  return PENDING_PREFS + ":" + bookScope(server(), principalId())
}

function sanitizePatch(raw: unknown): Partial<Preferences> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined
  const src = raw as Record<string, unknown>
  const out: Partial<Preferences> = {}
  if (src.theme === "stone" || src.theme === "zinc") out.theme = src.theme
  if (isValidAccent(src.accent)) out.accent = src.accent
  if (src.color_mode === "light" || src.color_mode === "dark" || src.color_mode === "system") out.color_mode = src.color_mode
  if (src.brand_mode === "both" || src.brand_mode === "icon" || src.brand_mode === "text") out.brand_mode = src.brand_mode
  if (typeof src.brand_title === "string" && src.brand_title.trim()) out.brand_title = src.brand_title
  if (typeof src.brand_icon === "string" && src.brand_icon.trim()) out.brand_icon = src.brand_icon
  if (src.nav_mode === "top" || src.nav_mode === "rail") out.nav_mode = src.nav_mode
  if (typeof src.rail_collapsed === "boolean") out.rail_collapsed = src.rail_collapsed
  if (typeof src.hide_amounts === "boolean") out.hide_amounts = src.hide_amounts
  if (Array.isArray(src.bento_widgets) && src.bento_widgets.every((id) => typeof id === "string" && WIDGETS.has(id))) {
    out.bento_widgets = src.bento_widgets as Preferences["bento_widgets"]
  }
  if (src.inventory_card_style === "ambient" || src.inventory_card_style === "thumb" || src.inventory_card_style === "cover") {
    out.inventory_card_style = src.inventory_card_style
  }
  if (typeof src.inventory_bg_opacity === "number" && Number.isInteger(src.inventory_bg_opacity) && src.inventory_bg_opacity >= 8 && src.inventory_bg_opacity <= 34) {
    out.inventory_bg_opacity = src.inventory_bg_opacity
  }
  if (
    Array.isArray(src.pinned_tools) && src.pinned_tools.length <= 8 &&
    src.pinned_tools.every((k) => typeof k === "string" && k.length > 0 && k.length <= 24) &&
    new Set(src.pinned_tools).size === src.pinned_tools.length
  ) {
    out.pinned_tools = src.pinned_tools as string[]
  }
  if (typeof src.ai_enabled === "boolean") out.ai_enabled = src.ai_enabled
  if (typeof src.ai_auto_classify === "boolean") out.ai_auto_classify = src.ai_auto_classify
  if (typeof src.ai_auto_create_category === "boolean") out.ai_auto_create_category = src.ai_auto_create_category
  if (typeof src.ai_auto_create_rules === "boolean") out.ai_auto_create_rules = src.ai_auto_create_rules
  return Object.keys(out).length ? out : undefined
}

export function pendingPrefsRevision(): number {
  return pendingRevision
}

export function readPendingPrefs(): Partial<Preferences> | undefined {
  if (isBookMember() || !sessionCurrent()) return undefined
  try {
    const raw = localStorage.getItem(scopedKey())
    return raw ? sanitizePatch(JSON.parse(raw)) : undefined
  } catch {
    return undefined
  }
}

export function hasPendingPrefs(): boolean {
  return readPendingPrefs() !== undefined
}

export function stagePendingPrefs(patch: Partial<Preferences>): Partial<Preferences> | undefined {
  if (isBookMember() || !sessionCurrent()) return undefined
  pendingRevision++
  const merged = sanitizePatch({ ...readPendingPrefs(), ...patch })
  try {
    if (merged) localStorage.setItem(scopedKey(), JSON.stringify(merged))
  } catch {
    // 私密浏览模式可能禁止本地存储。
  }
  return merged
}

export function clearPendingPrefs(expectedRevision?: number): void {
  if (expectedRevision !== undefined && expectedRevision !== pendingRevision) return
  if (isBookMember() || !sessionCurrent()) return
  try {
    localStorage.removeItem(scopedKey())
  } catch {
    // 私密浏览模式可能禁止本地存储。
  }
}

export async function syncPreferences(): Promise<Preferences> {
  const version = sessionVersion()
  const pending = readPendingPrefs()
  const rev = pendingRevision
  const remote = (await api("auth/preferences")) as Preferences
  if (!pending || isBookMember() || !sessionCurrent() || sessionVersion() !== version) return remote
  const merged: Preferences = { ...remote, ...pending }
  if (isOffline()) return merged
  if (flushing) {
    const saved = await flushing
    return saved ?? merged
  }
  const task = (async (): Promise<Preferences | undefined> => {
    try {
      const saved = (await api("auth/preferences", "PUT", merged)) as Preferences
      if (!sessionCurrent() || sessionVersion() !== version) return undefined
      if (pendingRevision === rev) {
        clearPendingPrefs(rev)
        if (pending.hide_amounts === false && saved.hide_amounts === false && !isOffline()) {
          writeHideOverride(false)
        }
      }
      writeBootPrefs(saved)
      return saved
    } catch (err) {
      if (err instanceof TypeError) return merged
      const status = (err as { httpStatus?: number })?.httpStatus
      if (typeof status === "number" && status >= 400 && status < 500 && pendingRevision === rev) {
        clearPendingPrefs(rev)
        return remote
      }
      return merged
    }
  })()
  flushing = task
  try {
    return (await task) ?? merged
  } finally {
    if (flushing === task) flushing = null
  }
}
