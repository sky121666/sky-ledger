import { apiOrigin, assertSession, currentBook, hasSessionMarker, isBookMember, isMygoSameOrigin, native, principalId, server, sessionVersion } from "./bookSession"
import { getAuthToken } from "./tokens"
import { isLocalLoopback, networkUnavailable, shouldCacheGet } from "./offlineRoutes"
import { isReplacingLedger, writeLedger } from "./syncGate"

export const authenticating = (path: string) => ["auth/login", "auth/init", "books/join"].includes(path)
let loggingIn = false

export async function written<T>(path: string, method: string, action: () => Promise<T>) {
  if (method === "GET") return action()
  if (isReplacingLedger() && (path === "backup/restore" || path === "backup/remote/restore" || path === "backup/clear-data")) return action()
  if (!authenticating(path)) return writeLedger(action)
  if (loggingIn) throw Error("正在登录，请稍候")
  loggingIn = true
  try { return await writeLedger(action) } finally { loggingIn = false }
}

export function requireMemberAccess(path: string, method: string, data?: unknown) {
  if (authenticating(path) || path === "auth/status" || !isBookMember()) return
  const route = path.split("?")[0]
  if (method === "GET" && [
    "auth/profile", "auth/preferences", "books", "accounts", "categories", "tags", "transactions", "templates", "recurring",
    "budgets", "widgets/bundle", "analytics/overview", "analytics/categories", "analytics/trend", "analytics/tags", "analytics/category-trend", "net-worth", "analytics/net-worth-history",
    "sync/status", "sync/pull",
  ].includes(route)) return
  if (method === "POST") {
    if (route === "auth/logout") return
    if (currentBook().role === "editor") {
      if (route === "transactions") return
      const ops = (data as { operations?: { action: string }[] })?.operations
      if (route === "transactions/sync" && Array.isArray(ops) && ops.length && ops.every(op => op.action === "create")) return
    }
  }
  throw Error("当前家庭成员无此操作权限")
}

export async function send(
  user: number, offline: (value: boolean) => void, path: string, method: string,
  data?: unknown, key?: string, extra?: Record<string, string>,
  options?: Pick<RequestInit, "signal" | "redirect">,
) {
  assertSession()
  const version = sessionVersion()
  const signIn = authenticating(path)
  const probe = path === "auth/status"
  requireMemberAccess(path, method, data)
  const headers = new Headers()
  if (data !== undefined) headers.set("Content-Type", "application/json")
  if (key) headers.set("Idempotency-Key", key)
  for (const [k, v] of Object.entries(extra ?? {})) {
    if (v && !["authorization", "x-book-id", "x-expected-user"].includes(k.toLowerCase())) headers.set(k, v)
  }
  if (!probe && !signIn) {
    if (hasSessionMarker() && (!principalId() || user !== principalId())) throw Error("登录身份已变更，请刷新页面")
    headers.set("X-Book-ID", currentBook().id)
    if (user > 0) headers.set("X-Expected-User", String(user))
  }
  const mygoSameOrigin = isMygoSameOrigin()
  const useBearer = native || mygoSameOrigin
  const token = useBearer && !signIn && getAuthToken()
  if (token) {
    headers.set("Authorization", "Bearer " + token)
    if (mygoSameOrigin) headers.set("X-Sky-Token", token)
  }
  const local = isLocalLoopback() || (mygoSameOrigin && !server())
  let res: Response
  try {
    // 外网断开不影响本机账本的回环或同源请求。
    if (method === "GET" && shouldCacheGet(path) && !local && networkUnavailable()) throw new TypeError("网络不可用")
    res = await fetch(apiOrigin() + "/api/v1/" + path, {
      method, headers, cache: "no-store",
      signal: options?.signal, redirect: options?.redirect,
      credentials: useBearer ? "omit" : "same-origin",
      body: data instanceof Blob ? data : JSON.stringify(data),
    })
  } catch (error) {
    assertSession(version)
    if (error instanceof TypeError && !local) offline(true)
    throw error
  }
  assertSession(version)
  offline(false)
  if (!res.ok) {
    const errBody = await res.json().catch(() => null)
    const message = errBody?.error?.message
    const errorCode = typeof errBody?.error?.code === "string" ? errBody.error.code : undefined
    assertSession(version)
    if (res.status === 401 && !signIn) window.dispatchEvent(new Event("expired"))
    throw Object.assign(Error(message || "请求失败 " + res.status), { httpStatus: res.status, errorCode })
  }
  return res
}
