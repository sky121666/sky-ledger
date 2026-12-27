import { saveDownload } from "./fileExport"
import { clearPaymentScope, ledgerPlugin as plugin } from "./ledgerNative"
import { createWidgetSync } from "./widgetBridge"
import { hasLocalLedger } from "./desktopBridge"
import { buildScope, deleteSnapshot, getSnapshot, putSnapshot, snapshotGeneration } from "./offlineStore"
import { isLocalGoRuntime, OfflineCacheMiss, shouldCacheGet } from "./offlineRoutes"
import { normalizeServerUrl } from "./serverConnect"
import {
  assertSession, forgetPrincipal, hasLocalCore, isBookMember, isMygoSameOrigin, legacyPrefix, mobile, native, principalId, server,
  sessionCurrent, sessionVersion, verifyPrincipal,
} from "./bookSession"
import { authenticating, send, written } from "./bookTransport"
import { clearAuthToken as eraseToken, getAuthToken, setAuthToken } from "./tokens"
import {
  applySnapshotOverlay, getActiveSyncUser, isOffline, onNetworkStateChange,
  scopeForPath, setActiveSyncUser, setOfflineState, setSnapshotOverlay,
} from "./bridgeState"

export { normalizeServerUrl, probeServer } from "./serverConnect"
export { isQuickUrl, onPairingUrl, onQuick, parsePairingUrl, parseQuickUrl } from "./quickEntryBridge"
export { hasLocalCore, hasLocalLedger, mobile, native, server, getAuthToken, setAuthToken }
export { getActiveSyncUser, isOffline, onNetworkStateChange, setActiveSyncUser, setOfflineState, setSnapshotOverlay }

export const unlock = async () => (await plugin.authenticateBiometric()).authenticated

export function clearAuthToken() {
  eraseToken()
  forgetPrincipal()
}

export const syncWidgetBundle = createWidgetSync(getActiveSyncUser)
let preferencesRevision = 0

export function clearAuthSnapshot(): void {
  void deleteSnapshot(buildScope(server(), "auth"), "auth/status")
}

export async function connect(value: string) {
  return switchServer(normalizeServerUrl(value))
}

export async function connectLocal() {
  if (!hasLocalCore()) throw Error("本机独立账本不可用")
  return switchServer("")
}

async function switchServer(origin: string) {
  if (server() !== origin) {
    const version = sessionVersion()
    await clearPaymentScope()
    assertSession(version)
    clearAuthSnapshot()
    eraseToken()
    forgetPrincipal(true)
    const detached = sessionVersion()
    await syncWidgetBundle(null)
    assertSession(detached)
    try {
      localStorage.removeItem("sky_auth_v2")
      localStorage.removeItem("sky_prefs_v2")
    } catch {
      /* ignore storage errors */
    }
  }
  if (origin) localStorage.setItem("server", origin)
  else localStorage.removeItem("server")
  location.reload()
}

// 消费正文或流式导出期间仍可能切换身份或替换账本。
function bodyGuard(path: string) {
  const version = sessionVersion()
  const scope = scopeForPath(path)
  const generation = snapshotGeneration(scope)
  return () => {
    assertSession(version)
    if (snapshotGeneration(scope) !== generation) throw Error("账本已更新，请重试")
  }
}

export async function request(
  path: string, method = "GET", data?: unknown, key?: string, extraHeaders?: Record<string, string>,
  options?: Pick<RequestInit, "signal" | "redirect">,
) {
  const check = bodyGuard(path)
  const upper = method.toUpperCase()
  return written(path, upper, async () => {
    const response = await send(getActiveSyncUser(), setOfflineState, path, upper, data, key, extraHeaders, options)
    // 原始文件和预览在收完响应头后可能仍在下载。消费正文时再次核对身份和快照代数。
    for (const name of ["json", "blob", "text", "arrayBuffer", "formData"] as const) {
      if (typeof response[name] !== "function") continue
      const read = response[name].bind(response)
      Object.defineProperty(response, name, { value: async () => {
        const value = await read()
        check()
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
  const reqUser = getActiveSyncUser()
  const reqScope = scopeForPath(path)
  const generation = snapshotGeneration(reqScope)
  const status = path === "auth/status"
  const preferences = path === "auth/preferences"
  const revision = preferencesRevision
  const outdated = () => !sessionCurrent() || version !== sessionVersion() ||
    generation !== snapshotGeneration(reqScope) || (!status && getActiveSyncUser() !== reqUser)
  if (upper !== "GET") return written(path, upper, async () => {
    const json = await (await send(reqUser, setOfflineState, path, upper, data, key, extraHeaders)).json()
    assertSession(version)
    if (preferences && upper === "PUT" && reqUser > 0 && !outdated() && shouldCacheGet(path)) {
      preferencesRevision++
      void putSnapshot(reqScope, path, json)
    }
    if (authenticating(path)) {
      if (path === "books/join" && !json?.book) throw Error("未收到家庭账本信息")
      verifyPrincipal(json?.user?.id, json.book, true)
      if (native || isMygoSameOrigin()) setAuthToken(json.token)
      setActiveSyncUser(json.user.id)
      if (!isBookMember() && !isLocalGoRuntime()) {
        const status = { authenticated: true, initialized: true, user: json.user }
        void putSnapshot(scopeForPath("auth/status"), "auth/status", status)
      }
    }
    return json
  })
  try {
    const json = await (await send(reqUser, setOfflineState, path, upper, data, key, extraHeaders)).json()
    if (outdated()) throw Error("账本已切换，请刷新后查看")
    if (preferences && revision !== preferencesRevision) throw Error("偏好已更新，请重试")
    if (status) acceptStatus(json)
    if (getActiveSyncUser() > 0 && shouldCacheGet(path)) void putSnapshot(scopeForPath(path), path, json)
    return applySnapshotOverlay(path, json)
  } catch (err) {
    if (!(err instanceof TypeError) || isLocalGoRuntime()) throw err
    if (!shouldCacheGet(path)) throw new TypeError("当前处于离线状态或无法连接服务器")
    if (!outdated() && (!status || principalId())) {
      const cached = await getSnapshot(reqScope, path)
      if (cached !== undefined && !outdated() && (!preferences || revision === preferencesRevision)) {
        if (status) acceptStatus(cached as Parameters<typeof acceptStatus>[0])
        return applySnapshotOverlay(path, cached)
      }
    }
    throw new OfflineCacheMiss()
  }
}

export async function download(path: string, name: string) {
  const check = bodyGuard(path)
  return saveDownload(await request(path), name, check)
}

const prefix = (user: number) => legacyPrefix(server(), user)
export async function record(data: object, user: number, key: string) {
  try {
    await api("transactions", "POST", data, key)
  } catch (error) {
    if (!(error instanceof TypeError) || isBookMember() || isLocalGoRuntime()) throw error
    localStorage.setItem(prefix(user) + key, JSON.stringify(data))
    return "已离线保存，联网后同步"
  }
}

export async function flush(user: number) {
  if (isLocalGoRuntime()) return
  const start = prefix(user)
  for (const id of Object.keys(localStorage).filter((k) => k.startsWith(start))) {
    const data = localStorage.getItem(id)
    if (data) {
      await api("transactions", "POST", JSON.parse(data), id.slice(start.length))
      localStorage.removeItem(id)
    }
  }
}
