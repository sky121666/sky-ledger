import { onlineManager } from "@tanstack/react-query"
import { apiOrigin, hasLocalCore, server, isBookMember, mobile, principalId, sessionCurrent } from "./bookSession"

export class OfflineCacheMiss extends Error {
  constructor() { super("当前处于离线状态且无本地缓存") }
}

// 快照只覆盖支持离线浏览的业务列表。新端点、历史、附件、邀请、设备和备份默认不落盘。
const offlineRoutes = new Set([
  "auth/status", "auth/preferences", "accounts", "categories", "tags", "transactions", "templates", "recurring",
  "budgets", "widgets/bundle", "analytics/overview", "analytics/categories", "analytics/trend", "analytics/tags", "analytics/category-trend", "net-worth", "analytics/net-worth-history",
  "inventory", "liabilities/overview", "liabilities/plans", "liabilities/lendings", "rules",
])

// 统一 MyGo 本地核心模式（桌面端或移动端本地 SQLite + localSyncEngine）以本地 Go 为唯一真相源，
// 前端离线队列、IndexedDB 快照和离线叠加层一律旁路，避免双写脑裂。
export function isLocalGoRuntime(): boolean {
  const localCore = typeof hasLocalCore === "function" && hasLocalCore()
  return !server() && (localCore || Boolean(apiOrigin()))
}

export function shouldCacheGet(path: string): boolean {
  if (isLocalGoRuntime()) return false
  return !isBookMember() && offlineRoutes.has(path.split("?")[0])
}

export function isLocalLoopback(): boolean {
  return isLocalGoRuntime()
}

export function networkUnavailable() {
  if (isLocalGoRuntime()) return false
  return !onlineManager.isOnline() || (typeof navigator !== "undefined" && navigator.onLine === false)
}

// WebView 挂起期间可能漏掉 online。仅在当前所有者回前台且系统明确报告联网时恢复一次。
export function recoverMobileNetwork(user: number) {
  if (isLocalGoRuntime()) return false
  if (!mobile || onlineManager.isOnline() || navigator.onLine !== true) return false
  if (!user || principalId() !== user || isBookMember() || !sessionCurrent()) return false
  onlineManager.setOnline(true)
  return true
}
