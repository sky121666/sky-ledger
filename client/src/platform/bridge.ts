import { App } from "@capacitor/app"
import { registerPlugin } from "@capacitor/core"
import { isTauri, invoke } from "@tauri-apps/api/core"
import { listen } from "@tauri-apps/api/event"
import { buildScope, deleteSnapshot, getSnapshot, putSnapshot, snapshotGeneration } from "./offlineStore"

import { normalizeServerUrl } from "./serverConnect"
export { normalizeServerUrl, probeServer } from "./serverConnect"

import {
  assertSession, forgetPrincipal, isBookMember, isPrimaryBook, legacyPrefix, mobile, native, principalId, server,
  sessionCurrent, sessionVersion, verifyPrincipal,
} from "./bookSession"
import { authenticating, send, written } from "./bookTransport"
import { clearAuthToken as eraseToken, getAuthToken, setAuthToken } from "./tokens"

export { mobile, native, server, getAuthToken, setAuthToken }

const plugin = registerPlugin<{
  drainPendingNotifications: () => Promise<{ items: unknown[] }>
  syncWidgetBundle: (args: { json: string }) => Promise<void>
  authenticateBiometric: () => Promise<{ authenticated: boolean }>
}>("LedgerWidget")

export const drainPendingNotifications = () => plugin.drainPendingNotifications()
export const unlock = async () => (await plugin.authenticateBiometric()).authenticated

export function clearAuthToken() {
  eraseToken()
  forgetPrincipal()
}

let activeUserId = 0
let offlineState = false
const networkListeners = new Set<() => void>()
let snapshotOverlay: ((path: string, data: unknown) => unknown) | null = null

export function setActiveSyncUser(userId: number): void {
  activeUserId = userId > 0 ? userId : 0
}

export function getActiveSyncUser(): number {
  return activeUserId
}

export function setSnapshotOverlay(fn: ((path: string, data: unknown) => unknown) | null): void {
  snapshotOverlay = fn
}

export function isOffline(): boolean {
  return offlineState
}

export function setOfflineState(next: boolean): void {
  if (offlineState === next) return
  offlineState = next
  networkListeners.forEach((fn) => fn())
}

export function onNetworkStateChange(fn: () => void): () => void {
  networkListeners.add(fn)
  return () => networkListeners.delete(fn)
}

function scopeForPath(path: string): string {
  return buildScope(server(), path.startsWith("auth/status") ? "auth" : activeUserId)
}

// 快照只覆盖支持离线浏览的业务列表。新端点、历史、附件、邀请、设备和备份默认不落盘。
const offlineRoutes = new Set([
  "auth/status", "auth/preferences", "accounts", "categories", "tags", "transactions", "templates", "recurring",
  "budgets", "widgets/bundle", "analytics/overview", "analytics/categories", "analytics/trend", "net-worth", "analytics/net-worth-history",
  "inventory", "liabilities/overview", "liabilities/plans", "rules",
])

function shouldCacheGet(path: string): boolean {
  return !isBookMember() && offlineRoutes.has(path.split("?")[0])
}

export function parseQuickUrl(url: string): "quick" | "ai" | null {
  if (url === "skyledger://quick-add") return "quick"
  if (url === "skyledger://ai-quick-entry") return "ai"
  return null
}

export function isQuickUrl(url: string) {
  return parseQuickUrl(url) !== null
}

export function onQuick(fn: (mode: "quick" | "ai") => void) {
  if (mobile) {
    let active = true
    function open(event?: { url: string }) {
      const mode = event && parseQuickUrl(event.url)
      if (active && mode) fn(mode)
    }
    const stop = App.addListener("appUrlOpen", open).catch(() => undefined)
    void App.getLaunchUrl()
      .then(open)
      .catch(() => undefined)
    return () => {
      active = false
      void stop.then((handle) => handle?.remove())
    }
  }
  if (!isTauri()) return
  const stop = listen("ledger:quick-add", () => fn("quick")).catch(() => undefined)
  return () => {
    void stop.then((f) => f?.())
  }
}

export function clearAuthSnapshot(): void {
  void deleteSnapshot(buildScope(server(), "auth"), "auth/status")
}

export function connect(value: string) {
  const origin = normalizeServerUrl(value)
  if (server() !== origin) {
    clearAuthSnapshot()
    clearAuthToken()
    void syncWidgetBundle(null)
    try {
      localStorage.removeItem("sky_auth_v2")
      localStorage.removeItem("sky_prefs_v2")
    } catch {
      /* ignore storage errors */
    }
  }
  localStorage.setItem("server", origin)
  location.reload()
}

export async function syncWidgetBundle(bundle: unknown) {
  if (bundle && (!sessionCurrent() || !isPrimaryBook() || !activeUserId)) return
  const json = bundle ? JSON.stringify(bundle) : ""
  try {
    if (isTauri()) await invoke("sync_widget_bundle", { json })
    else if (mobile) await plugin.syncWidgetBundle({ json })
  } catch {
    /* optional extension */
  }
}

export async function request(
  path: string, method = "GET", data?: unknown, key?: string, extraHeaders?: Record<string, string>,
  options?: Pick<RequestInit, "signal" | "redirect">,
) {
  const version = sessionVersion()
  const scope = scopeForPath(path)
  const generation = snapshotGeneration(scope)
  const upper = method.toUpperCase()
  return written(path, upper, async () => {
    const response = await send(activeUserId, setOfflineState, path, upper, data, key, extraHeaders, options)
    // 原始文件和预览在收完响应头后可能仍在下载。消费正文时再次核对身份和快照代数。
    for (const name of ["json", "blob", "text", "arrayBuffer", "formData"] as const) {
      if (typeof response[name] !== "function") continue
      const read = response[name].bind(response)
      Object.defineProperty(response, name, { value: async () => {
        const value = await read()
        assertSession(version)
        if (snapshotGeneration(scope) !== generation) throw Error("账本已更新，请重试")
        return value
      } })
    }
    return response
  })
}

function acceptStatus(status: { authenticated?: boolean; user?: { id: number }; book?: import("./bookSession").Book }) {
  if (!status.authenticated || !status.user) {
    if (principalId()) {
      clearAuthSnapshot()
      clearAuthToken()
      window.dispatchEvent(new Event("expired"))
    }
    setActiveSyncUser(0)
    return
  }
  const token = native && !principalId() && getAuthToken()
  verifyPrincipal(status.user.id, status.book)
  if (token) setAuthToken(token)
  setActiveSyncUser(status.user.id)
}

export async function api(path: string, method = "GET", data?: unknown, key?: string, extraHeaders?: Record<string, string>) {
  const upper = method.toUpperCase()
  const version = sessionVersion()
  if (upper !== "GET") return written(path, upper, async () => {
    const json = await (await send(activeUserId, setOfflineState, path, upper, data, key, extraHeaders)).json()
    assertSession(version)
    if (authenticating(path)) {
      if (path === "books/join" && !json?.book) throw Error("未收到家庭账本信息")
      verifyPrincipal(json?.user?.id, json.book, true)
      if (native) setAuthToken(json.token)
      setActiveSyncUser(json.user.id)
      if (!isBookMember()) {
        const status = { authenticated: true, initialized: true, user: json.user }
        void putSnapshot(scopeForPath("auth/status"), "auth/status", status)
      }
    }
    return json
  })
  const reqUser = activeUserId
  const reqScope = scopeForPath(path)
  const generation = snapshotGeneration(reqScope)
  const status = path === "auth/status"
  const outdated = () => !sessionCurrent() || version !== sessionVersion() ||
    generation !== snapshotGeneration(reqScope) || (!status && activeUserId !== reqUser)
  try {
    const json = await (await send(reqUser, setOfflineState, path, upper, data, key, extraHeaders)).json()
    if (outdated()) throw Error("账本已切换，请刷新后查看")
    if (status) acceptStatus(json)
    if (activeUserId > 0 && shouldCacheGet(path)) void putSnapshot(scopeForPath(path), path, json)
    return snapshotOverlay ? snapshotOverlay(path, json) : json
  } catch (err) {
    if (!(err instanceof TypeError)) throw err
    if (!outdated() && shouldCacheGet(path) && (!status || principalId())) {
      const cached = await getSnapshot(reqScope, path)
      if (cached !== undefined && !outdated()) {
        if (status) acceptStatus(cached as Parameters<typeof acceptStatus>[0])
        return snapshotOverlay ? snapshotOverlay(path, cached) : cached
      }
    }
    throw Error("当前处于离线状态且无本地缓存")
  }
}

export async function download(path: string, name: string) {
  const link = document.createElement("a")
  link.href = URL.createObjectURL(await (await request(path)).blob())
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 10000)
}

const prefix = (user: number) => legacyPrefix(server(), user)
export async function record(data: object, user: number, key: string) {
  try {
    await api("transactions", "POST", data, key)
  } catch (error) {
    if (!(error instanceof TypeError) || isBookMember()) throw error
    localStorage.setItem(prefix(user) + key, JSON.stringify(data))
    return "已离线保存，联网后同步"
  }
}

export async function flush(user: number) {
  const start = prefix(user)
  for (const id of Object.keys(localStorage).filter((k) => k.startsWith(start))) {
    const data = localStorage.getItem(id)
    if (data) {
      await api("transactions", "POST", JSON.parse(data), id.slice(start.length))
      localStorage.removeItem(id)
    }
  }
}
