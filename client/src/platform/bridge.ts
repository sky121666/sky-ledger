import { App } from "@capacitor/app"
import { Capacitor, registerPlugin } from "@capacitor/core"
import { isTauri, invoke } from "@tauri-apps/api/core"
import { listen } from "@tauri-apps/api/event"
import { buildScope, deleteSnapshot, getSnapshot, putSnapshot } from "./offlineStore"

import { normalizeServerUrl } from "./serverConnect"
export { normalizeServerUrl, probeServer } from "./serverConnect"

const TOKEN_STORAGE_KEY = "sky_native_token_v2"
const LEGACY_TOKEN_KEY = "token"

const plugin = registerPlugin<{
  drainPendingNotifications: () => Promise<{ items: unknown[] }>
  syncWidgetBundle: (args: { json: string }) => Promise<void>
  authenticateBiometric: () => Promise<{ authenticated: boolean }>
}>("LedgerWidget")

export const drainPendingNotifications = () => plugin.drainPendingNotifications()
export const mobile = Capacitor.isNativePlatform()
export const native = isTauri() || mobile
export const unlock = async () => (await plugin.authenticateBiometric()).authenticated

export function getAuthToken(): string | null {
  try {
    const persistent = localStorage.getItem(TOKEN_STORAGE_KEY)
    if (persistent) return persistent
    const legacy = sessionStorage.getItem(LEGACY_TOKEN_KEY)
    if (legacy) {
      localStorage.setItem(TOKEN_STORAGE_KEY, legacy)
      sessionStorage.removeItem(LEGACY_TOKEN_KEY)
      return legacy
    }
  } catch {
    return null
  }
  return null
}

export function setAuthToken(token: string): void {
  try {
    localStorage.setItem(TOKEN_STORAGE_KEY, token)
    sessionStorage.removeItem(LEGACY_TOKEN_KEY)
  } catch {
    /* ignore quota errors */
  }
}

export function clearAuthToken(): void {
  try {
    localStorage.removeItem(TOKEN_STORAGE_KEY)
    sessionStorage.removeItem(LEGACY_TOKEN_KEY)
  } catch {
    /* ignore storage errors */
  }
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

function shouldCacheGet(path: string): boolean {
  return !path.startsWith("backup/export") && !path.startsWith("transactions/duplicates") && !path.startsWith("transactions/export")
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

export const server = () => (native ? localStorage.getItem("server") || "" : "")

export function clearAuthSnapshot(): void {
  void deleteSnapshot(buildScope(server(), "auth"), "auth/status")
}

export function connect(value: string) {
  const origin = normalizeServerUrl(value)
  if (server() !== origin) {
    clearAuthToken()
    clearAuthSnapshot()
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
  const json = bundle ? JSON.stringify(bundle) : ""
  try {
    if (isTauri()) await invoke("sync_widget_bundle", { json })
    else if (mobile) await plugin.syncWidgetBundle({ json })
  } catch {
    /* optional extension */
  }
}

export async function request(path: string, method = "GET", data?: unknown, key?: string, extraHeaders?: Record<string, string>) {
  const headers = new Headers()
  if (data !== undefined) headers.set("Content-Type", "application/json")
  if (key) headers.set("Idempotency-Key", key)
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) {
      if (v) headers.set(k, v)
    }
  }
  const token = getAuthToken()
  if (native && token) headers.set("Authorization", "Bearer " + token)
  let res: Response
  try {
    res = await fetch(server() + "/api/v1/" + path, {
      method,
      headers,
      credentials: native ? "omit" : "same-origin",
      body: data instanceof Blob ? data : JSON.stringify(data),
    })
  } catch (err) {
    if (err instanceof TypeError) setOfflineState(true)
    throw err
  }
  setOfflineState(false)
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith("auth/login")) window.dispatchEvent(new Event("expired"))
    throw Error((await res.json().catch(() => null))?.error?.message || "请求失败 " + res.status)
  }
  return res
}

export async function api(path: string, method = "GET", data?: unknown, key?: string, extraHeaders?: Record<string, string>) {
  const upper = method.toUpperCase()
  if (upper !== "GET") {
    return (await request(path, method, data, key, extraHeaders)).json()
  }
  const reqUser = activeUserId
  const reqScope = scopeForPath(path)
  try {
    const json = await (await request(path, method, data, key, extraHeaders)).json()
    if (shouldCacheGet(path)) {
      if (path.startsWith("auth/status")) {
        setActiveSyncUser(json?.user?.id ? Number(json.user.id) : 0)
        void putSnapshot(reqScope, path, json)
      } else if (reqUser > 0 && activeUserId === reqUser) {
        void putSnapshot(reqScope, path, json)
      }
    }
    return snapshotOverlay ? snapshotOverlay(path, json) : json
  } catch (err) {
    if (!(err instanceof TypeError)) throw err
    if (shouldCacheGet(path)) {
      const cached = await getSnapshot(reqScope, path)
      if (cached !== undefined) {
        if (path.startsWith("auth/status") && (cached as { user?: { id?: number } })?.user?.id) {
          setActiveSyncUser(Number((cached as { user: { id: number } }).user.id))
        }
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

const prefix = (user: number) => "ledger:" + server() + ":" + user + ":"
export async function record(data: object, user: number, key: string) {
  try {
    await api("transactions", "POST", data, key)
  } catch (error) {
    if (!(error instanceof TypeError)) throw error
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
