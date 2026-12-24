import { assertSession, isBookMember, principalId, sessionVersion } from "./bookSession"
import { useSyncExternalStore } from "react"
import type { QueryClient } from "@tanstack/react-query"
import type { OutboxItem, OutboxPayload, SyncOp, SyncOpResult, Transaction } from "@/types/api"
import { api, getActiveSyncUser, isOffline, onNetworkStateChange, server, setActiveSyncUser, setOfflineState, setSnapshotOverlay } from "./bridge"
import { buildScope, listOutbox, mutateOutbox, OfflineStorageError } from "./offlineStore"
import { isLocalLoopback, networkUnavailable, recoverMobileNetwork } from "./offlineRoutes"
import { canForceConflict, coalesceCreate, coalesceDelete, coalesceUpdate, migrateLegacyLocalStorage, prepareUploads, reconcileUploads, retryReviewedConflict } from "./syncOutbox"
import { isReplacingLedger, replaceLedger, writeLedger } from "./syncGate"
import { clearSnapshots, overlaySnapshot, refreshSnapshots } from "./syncSnapshots"

export interface SyncStatus {
  offline: boolean
  syncing: boolean
  pendingCount: number
  conflictCount: number
  items: OutboxItem[]
  storageError?: string
}
export interface SyncFlushResult { applied: number; conflicts: number; failed: boolean; message?: string }

const listeners = new Set<() => void>()
// 请求丢失响应且本机写入也失败时，仅为原表单重试保留请求内容，不计入已保存或待同步。
const unconfirmedCreates = new Map<string, OutboxPayload>()
let itemsCache: OutboxItem[] = []
let storageError: string | undefined
let syncing = false
let networkSubscribed = false
let inFlight: Promise<SyncFlushResult> | null = null
let activeClient: QueryClient | null = null
let activeUser = 0
let sessionGen = 0
let currentSnapshot: SyncStatus = { offline: false, syncing: false, pendingCount: 0, conflictCount: 0, items: [] }

function ensureNetworkListener() {
  if (networkSubscribed) return
  networkSubscribed = true
  onNetworkStateChange(emit)
  if (currentSnapshot.offline !== isOffline()) currentSnapshot = { ...currentSnapshot, offline: isOffline() }
}

function emit() {
  currentSnapshot = {
    offline: isOffline(), syncing, storageError,
    pendingCount: itemsCache.filter((i) => i.status === "pending").length,
    conflictCount: itemsCache.filter((i) => i.status !== "pending").length,
    items: itemsCache,
  }
  listeners.forEach((fn) => fn())
}

export function clearLedgerSnapshots() {
  unconfirmedCreates.clear()
  clearSnapshots()
}

export function getSyncStatus(): SyncStatus {
  return { ...currentSnapshot, offline: isOffline() }
}

export async function withLedgerReplacement<T>(action: () => Promise<T>): Promise<T> {
  if (inFlight || itemsCache.length || unconfirmedCreates.size) throw Error("本机有尚未完成的同步操作，无法替换账本")
  return replaceLedger(action)
}

export function clearSyncMemory(): void {
  sessionGen += 1
  itemsCache = []
  activeUser = 0
  storageError = undefined
  inFlight = null
  syncing = false
  clearLedgerSnapshots()
  emit()
}

export function useSyncStatus(): SyncStatus {
  ensureNetworkListener()
  return useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb) }, () => currentSnapshot, () => currentSnapshot)
}

async function commit(user: number, change?: (items: OutboxItem[]) => OutboxItem[]): Promise<OutboxItem[]> {
  const gen = sessionGen, version = sessionVersion()
  const scope = buildScope(server(), user)
  assertSession()
  if (isBookMember()) throw Error("家庭成员需联网记账")
  if ((principalId() && principalId() !== user) || (activeUser && activeUser !== user)) throw Error("当前用户已变更，无法操作其他账本")
  let rows: OutboxItem[]
  try {
    rows = await (change ? writeLedger(() => mutateOutbox(scope, change)) : listOutbox(scope))
  } catch (error) {
    if (gen === sessionGen && error instanceof OfflineStorageError) {
      storageError = error.message
      emit()
    }
    throw error
  }
  if (gen !== sessionGen || version !== sessionVersion()) return []
  itemsCache = rows
  storageError = undefined
  emit()
  refreshSnapshots(activeClient, rows)
  return rows
}

export async function hydrateOutbox(user: number): Promise<OutboxItem[]> {
  try {
    return await commit(user)
  } catch (error) {
    if (!(error instanceof OfflineStorageError)) throw error
    return itemsCache
  }
}

export async function enqueueOutboxCreate(user: number, clientKey: string, payload: OutboxPayload, meta?: OutboxItem["meta"]): Promise<string> {
  const key = `${buildScope(server(), user)}::${clientKey}`
  const submitted = unconfirmedCreates.get(key)
  try {
    await commit(user, (items) => coalesceCreate(items, clientKey, payload, meta, submitted))
    unconfirmedCreates.delete(key)
  } catch (error) {
    if (!submitted || !(error instanceof OfflineStorageError)) throw error
    throw Error(`无法确认服务器是否已入账。${error.message}，请勿另建同一笔记录`, { cause: error })
  }
  return "已存本机，联网后自动同步"
}

export async function enqueueOutboxUpdate(user: number, targetId: number, payload: OutboxPayload, baseUpdatedAt?: string, meta?: OutboxItem["meta"]): Promise<string> {
  await commit(user, (items) => coalesceUpdate(items, targetId, payload, baseUpdatedAt, meta))
  return "修改已存本机，待同步"
}

export async function enqueueOutboxDelete(user: number, targetId: number, baseUpdatedAt?: string, prevTx?: Transaction): Promise<string> {
  await commit(user, (items) => coalesceDelete(items, targetId, baseUpdatedAt, prevTx))
  return targetId < 0 ? "已取消待同步记录" : "删除操作已存本机，待同步"
}

export function saveTransactionOfflineAware(args: { user: number; editId?: number; baseUpdatedAt?: string; clientKey: string; body: OutboxPayload; meta?: OutboxItem["meta"] }): Promise<unknown> {
  return writeLedger(async () => {
    const { user, editId, baseUpdatedAt, clientKey, body, meta } = args
    const key = `${buildScope(server(), user)}::${clientKey}`
    const gen = sessionGen
    const saveLocal = () => editId ? enqueueOutboxUpdate(user, editId, body, baseUpdatedAt, meta) : enqueueOutboxCreate(user, clientKey, body, meta)
    // 继续编辑已排队的记录时，沿用同一条队列，避免在线成功后误删并发写入的新版本。
    const unconfirmed = unconfirmedCreates.get(key)
    if (unconfirmed && JSON.stringify(unconfirmed) !== JSON.stringify(body)) return saveLocal()
    if ((!isLocalLoopback() && isOffline()) || (editId && (editId < 0 || itemsCache.some((i) => i.transaction_id === editId)))) return saveLocal()
    try {
      if (editId) return await api(`transactions/${editId}`, "PUT", body, undefined, baseUpdatedAt ? { "If-Unmodified-Since": baseUpdatedAt } : undefined)
      const saved = await api("transactions", "POST", body, clientKey)
      unconfirmedCreates.delete(key)
      return saved
    } catch (err) {
      if (!(err instanceof TypeError) || gen !== sessionGen) throw err
      if (!editId && !unconfirmedCreates.has(key)) unconfirmedCreates.set(key, body)
      return saveLocal()
    }
  })
}

export async function deleteTransactionOfflineAware(user: number, id: number, baseUpdatedAt?: string, prevTx?: Transaction): Promise<string> {
  return writeLedger(async () => {
    if (id < 0 || (!isLocalLoopback() && isOffline()) || itemsCache.some((i) => i.transaction_id === id)) return enqueueOutboxDelete(user, id, baseUpdatedAt, prevTx)
    try {
      await api(`transactions/${id}`, "DELETE", undefined, undefined, baseUpdatedAt ? { "If-Unmodified-Since": baseUpdatedAt } : undefined)
      return "已删除"
    } catch (err) {
      if (!(err instanceof TypeError) || !isOffline()) throw err
      return enqueueOutboxDelete(user, id, baseUpdatedAt, prevTx)
    }
  })
}

export function flushOutbox(user: number, onApplied?: () => Promise<unknown> | void): Promise<SyncFlushResult> {
  if (isReplacingLedger()) return Promise.resolve({ applied: 0, conflicts: 0, failed: true, message: "正在替换账本，暂时无法同步" })
  if (inFlight) return inFlight
  const gen = sessionGen, version = sessionVersion()
  const current = () => gen === sessionGen && version === sessionVersion()
  inFlight = (async () => {
    let applied = 0
    let conflicts = 0
    let refresh = false
    const attempted = new Set<string>()
    syncing = true
    emit()
    try {
      for (let round = 0; round < 10 && current(); round++) {
        const operations: SyncOp[] = []
        await commit(user, (items) => prepareUploads(items, operations, attempted))
        if (!current() || !operations.length) break
        const res = (await api("transactions/sync", "POST", { operations })) as { results: SyncOpResult[] }
        if (!current()) break
        const byOp = new Map(res.results.map((r) => [r.op_id, r]))
        if (operations.some((op) => !byOp.has(op.op_id))) throw Error("同步结果不完整，请重试")
        const rows = await commit(user, (items) => reconcileUploads(items, byOp))
        const blocked = new Set(rows.filter((item) => item.status === "conflict").map((item) => item.op_id))
        for (const { op_id, status } of res.results) {
          const acknowledged = status === "applied" || status === "duplicate_ignored"
          refresh ||= acknowledged
          if (acknowledged && !blocked.has(op_id)) applied++
          else conflicts++
        }
        if (!itemsCache.some((i) => i.status === "pending")) break
      }
      if (refresh && current()) await onApplied?.()
      return { applied, conflicts, failed: false }
    } catch (err) {
      if (current() && err instanceof TypeError) setOfflineState(true)
      return { applied, conflicts, failed: true, message: err instanceof OfflineStorageError ? err.message : "同步失败，请稍后重试" }
    } finally {
      if (gen === sessionGen) {
        syncing = false
        emit()
      }
    }
  })().finally(() => { if (gen === sessionGen) inFlight = null })
  return inFlight
}

export { canForceConflict }

export async function resolveOutboxConflict(user: number, opId: string, action: "force" | "discard", onApplied?: () => Promise<unknown> | void): Promise<void> {
  const gen = sessionGen
  await commit(user, (items) => {
    const existing = items.find((i) => i.op_id === opId)
    if (!existing || existing.status === "pending") throw Error("该操作已变更，无法继续处理，请刷新")
    if (action === "discard") return items.filter((cur) => cur !== existing)
    const next = retryReviewedConflict(existing)
    return items.map((cur) => cur === existing ? next : cur)
  })
  if (gen !== sessionGen) return
  if (action === "discard") {
    await onApplied?.()
    return
  }
  const res = await flushOutbox(user, onApplied)
  if (res.failed) throw Error(res.message)
}

export function ensureSnapshotOverlay(): void {
  ensureNetworkListener()
  setSnapshotOverlay((path, raw) => overlaySnapshot(path, raw, itemsCache, activeClient))
}

export function startSyncLoop(user: number, queryClient: QueryClient, onApplied: () => Promise<unknown>): () => void {
  ensureSnapshotOverlay()
  if (activeUser > 0 && activeUser !== user) clearSyncMemory()
  activeUser = user
  activeClient = queryClient
  setActiveSyncUser(user)
  const gen = sessionGen, version = sessionVersion()
  const scope = buildScope(server(), user)
  const current = () => gen === sessionGen && version === sessionVersion() && activeClient === queryClient && getActiveSyncUser() === user
  const runSync = () => { if (current() && !networkUnavailable()) void flushOutbox(user, onApplied) }
  void writeLedger(() => migrateLegacyLocalStorage(server(), user, scope)).catch(() => undefined)
    .then(() => current() ? hydrateOutbox(user) : [])
    .then((items) => { if (items.length) runSync() })
  const onOnline = () => { if (!isLocalLoopback()) setOfflineState(false); queueMicrotask(runSync) }
  const onOffline = () => { if (!isLocalLoopback()) setOfflineState(true) }
  const onVisible = () => {
    if (document.visibilityState !== "visible" || !current() || isReplacingLedger()) return
    if (recoverMobileNetwork(user)) setOfflineState(false)
    runSync()
  }
  window.addEventListener("online", onOnline)
  window.addEventListener("offline", onOffline)
  document.addEventListener("visibilitychange", onVisible)
  const timer = window.setInterval(() => { if (currentSnapshot.pendingCount > 0) runSync() }, 30_000)
  return () => {
    window.clearInterval(timer)
    window.removeEventListener("online", onOnline)
    window.removeEventListener("offline", onOffline)
    document.removeEventListener("visibilitychange", onVisible)
    if (activeClient === queryClient) {
      activeClient = null
      clearSnapshots()
      setSnapshotOverlay(null)
    }
  }
}
