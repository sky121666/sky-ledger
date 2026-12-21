import { useSyncExternalStore } from "react"
import type { QueryClient } from "@tanstack/react-query"
import type { AccountsResponse, OutboxItem, OutboxPayload, SyncOp, SyncOpResult, Transaction, TransactionsResponse, WidgetsBundle } from "@/types/api"
import { api, isOffline, onNetworkStateChange, server, setActiveSyncUser, setOfflineState, setSnapshotOverlay } from "./bridge"
import { buildScope, deleteOutboxItem, listOutbox, putOutboxItem } from "./offlineStore"
import { coalesceCreate, coalesceDelete, coalesceUpdate, makeOpId, migrateLegacyLocalStorage, reconcileAppliedItem } from "./syncOutbox"
import { applyAccountsOverlay, applyBundleOverlay, applyTransactionsOverlay } from "./syncOverlay"

export interface SyncStatus { offline: boolean; syncing: boolean; pendingCount: number; conflictCount: number; items: OutboxItem[] }
export interface SyncFlushResult { applied: number; conflicts: number; failed: boolean }

const listeners = new Set<() => void>()
const rawSnapshots = new Map<string, unknown>()
let itemsCache: OutboxItem[] = []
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
}

function emit() {
  currentSnapshot = {
    offline: isOffline(),
    syncing,
    pendingCount: itemsCache.filter((i) => i.status === "pending").length,
    conflictCount: itemsCache.filter((i) => i.status !== "pending").length,
    items: itemsCache,
  }
  listeners.forEach((fn) => fn())
}

function applyOverlay(path: string, raw: unknown): unknown {
  if (path.startsWith("transactions?")) {
    rawSnapshots.set(path, raw)
    return applyTransactionsOverlay(path, raw as TransactionsResponse, itemsCache)
  }
  if (path === "accounts" || path.startsWith("accounts?")) {
    rawSnapshots.set(path, raw)
    return applyAccountsOverlay(raw as AccountsResponse, itemsCache)
  }
  if (path.startsWith("widgets/bundle")) {
    rawSnapshots.set(path, raw)
    return applyBundleOverlay(path, raw as WidgetsBundle, itemsCache)
  }
  return raw
}

function refreshCachedOverlays() {
  if (!activeClient) return
  for (const [path, raw] of rawSnapshots.entries()) {
    if (activeClient.getQueryData([path]) === undefined) continue
    activeClient.setQueryData([path], applyOverlay(path, raw))
  }
}

export function clearSyncMemory(): void {
  sessionGen += 1
  itemsCache = []
  activeUser = 0
  rawSnapshots.clear()
  emit()
}

export function useSyncStatus(): SyncStatus {
  ensureNetworkListener()
  return useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb) }, () => currentSnapshot, () => currentSnapshot)
}

async function clearStaleOpsForTx(user: number, txId: number): Promise<void> {
  const scope = buildScope(server(), user)
  const stale = itemsCache.filter((i) => i.transaction_id === txId)
  if (!stale.length) return
  itemsCache = itemsCache.filter((i) => i.transaction_id !== txId)
  emit()
  refreshCachedOverlays()
  for (const item of stale) await deleteOutboxItem(scope, item.op_id)
}

export async function hydrateOutbox(user: number): Promise<OutboxItem[]> {
  const gen = sessionGen
  const rows = await listOutbox(buildScope(server(), user))
  if (gen !== sessionGen) return []
  itemsCache = rows
  emit()
  refreshCachedOverlays()
  return itemsCache
}

export async function enqueueOutboxCreate(user: number, clientKey: string, payload: OutboxPayload, meta?: OutboxItem["meta"]): Promise<string> {
  itemsCache = await coalesceCreate(buildScope(server(), user), itemsCache, clientKey, payload, meta)
  emit(); refreshCachedOverlays()
  return "已离线保存，联网后自动同步"
}

export async function enqueueOutboxUpdate(user: number, targetId: number, payload: OutboxPayload, baseUpdatedAt?: string, meta?: OutboxItem["meta"]): Promise<string> {
  const res = await coalesceUpdate(buildScope(server(), user), itemsCache, targetId, payload, baseUpdatedAt, meta)
  itemsCache = res.next
  emit(); refreshCachedOverlays()
  return res.message
}

export async function enqueueOutboxDelete(user: number, targetId: number, baseUpdatedAt?: string, prevTx?: Transaction): Promise<string> {
  const res = await coalesceDelete(buildScope(server(), user), itemsCache, targetId, baseUpdatedAt, prevTx)
  itemsCache = res.next
  emit(); refreshCachedOverlays()
  return res.message
}

export async function saveTransactionOfflineAware(args: { user: number; editId?: number; baseUpdatedAt?: string; clientKey: string; body: OutboxPayload; meta?: OutboxItem["meta"] }): Promise<unknown> {
  const { user, editId, baseUpdatedAt, clientKey, body, meta } = args
  if (editId && editId < 0) return enqueueOutboxUpdate(user, editId, body, baseUpdatedAt, meta)
  if (isOffline()) return editId ? enqueueOutboxUpdate(user, editId, body, baseUpdatedAt, meta) : enqueueOutboxCreate(user, clientKey, body, meta)
  try {
    if (editId) {
      const res = await api(`transactions/${editId}`, "PUT", body, undefined, baseUpdatedAt ? { "If-Unmodified-Since": baseUpdatedAt } : undefined)
      await clearStaleOpsForTx(user, editId)
      return res
    }
    return await api("transactions", "POST", body, clientKey)
  } catch (err) {
    if (!(err instanceof TypeError)) throw err
    return editId ? enqueueOutboxUpdate(user, editId, body, baseUpdatedAt, meta) : enqueueOutboxCreate(user, clientKey, body, meta)
  }
}

export async function deleteTransactionOfflineAware(user: number, id: number, baseUpdatedAt?: string, prevTx?: Transaction): Promise<string> {
  if (id < 0 || isOffline()) return enqueueOutboxDelete(user, id, baseUpdatedAt, prevTx)
  try {
    await api(`transactions/${id}`, "DELETE", undefined, undefined, baseUpdatedAt ? { "If-Unmodified-Since": baseUpdatedAt } : undefined)
    await clearStaleOpsForTx(user, id)
    return "已删除"
  } catch (err) {
    if (!(err instanceof TypeError)) throw err
    return enqueueOutboxDelete(user, id, baseUpdatedAt, prevTx)
  }
}

export function flushOutbox(user: number, onApplied?: () => Promise<unknown> | void): Promise<SyncFlushResult> {
  if (inFlight) return inFlight
  const gen = sessionGen
  inFlight = (async () => {
    const scope = buildScope(server(), user)
    let applied = 0
    let conflicts = 0
    const attempted = new Set<string>()
    syncing = true
    emit()
    try {
      for (let round = 0; round < 10; round++) {
        if (gen !== sessionGen) return { applied, conflicts, failed: false }
        const batch = itemsCache.filter((i) => i.status === "pending" && !attempted.has(i.op_id)).slice(0, 100)
        if (!batch.length) break
        const sentByOp = new Map(batch.map((i) => [i.op_id, i]))
        batch.forEach((i) => attempted.add(i.op_id))
        const ops: SyncOp[] = batch.map((i) => ({ op_id: i.op_id, action: i.action, transaction_id: i.transaction_id, client_key: i.client_key, base_updated_at: i.base_updated_at, force: i.force, payload: i.payload }))
        const res = (await api("transactions/sync", "POST", { operations: ops })) as { results: SyncOpResult[] }
        if (gen !== sessionGen) return { applied, conflicts, failed: false }
        const byOp = new Map((res.results ?? []).map((r) => [r.op_id, r]))
        for (const sent of batch) {
          const result = byOp.get(sent.op_id)
          const current = itemsCache.find((cur) => cur.op_id === sent.op_id)
          if (!result || !current) continue
          if (result.status === "applied" || result.status === "duplicate_ignored") {
            applied += 1
            const next = reconcileAppliedItem(sentByOp.get(sent.op_id)!, current, result)
            if (!next) {
              itemsCache = itemsCache.filter((cur) => cur.op_id !== sent.op_id)
              await deleteOutboxItem(scope, sent.op_id)
            } else {
              itemsCache = itemsCache.map((cur) => (cur.op_id === sent.op_id ? next : cur))
              await putOutboxItem(scope, next)
            }
          } else {
            conflicts += 1
            const next: OutboxItem = { ...current, status: result.status === "conflict" ? "conflict" : "error", message: result.message || "同步冲突", server_transaction: result.server_transaction }
            itemsCache = itemsCache.map((cur) => (cur.op_id === sent.op_id ? next : cur))
            await putOutboxItem(scope, next)
          }
        }
      }
      if (applied > 0 && gen === sessionGen) await onApplied?.()
      return { applied, conflicts, failed: false }
    } catch (err) {
      if (err instanceof TypeError) setOfflineState(true)
      return { applied, conflicts, failed: true }
    } finally {
      syncing = false
      emit()
      refreshCachedOverlays()
    }
  })().finally(() => { inFlight = null })
  return inFlight
}

export async function resolveOutboxConflict(user: number, opId: string, action: "force" | "discard", onApplied?: () => Promise<unknown> | void): Promise<void> {
  const scope = buildScope(server(), user)
  if (action === "discard") {
    itemsCache = itemsCache.filter((cur) => cur.op_id !== opId)
    emit(); refreshCachedOverlays()
    await deleteOutboxItem(scope, opId)
    await onApplied?.()
    return
  }
  const existing = itemsCache.find((i) => i.op_id === opId)
  if (!existing) return
  const next: OutboxItem = { ...existing, op_id: makeOpId(), force: true, status: "pending", message: undefined }
  itemsCache = itemsCache.map((cur) => (cur.op_id === opId ? next : cur))
  emit()
  await deleteOutboxItem(scope, opId)
  await putOutboxItem(scope, next)
  const res = await flushOutbox(user, onApplied)
  if (res.failed) throw Error("当前仍无法连接服务端，稍后重试")
}

export function ensureSnapshotOverlay(): void { ensureNetworkListener(); setSnapshotOverlay(applyOverlay) }

export function startSyncLoop(user: number, queryClient: QueryClient, onApplied: () => Promise<unknown>): () => void {
  ensureSnapshotOverlay()
  if (activeUser > 0 && activeUser !== user) clearSyncMemory()
  activeUser = user
  activeClient = queryClient
  setActiveSyncUser(user)
  const gen = sessionGen
  const scope = buildScope(server(), user)
  const runSync = () => { if (navigator.onLine) void flushOutbox(user, onApplied) }
  void migrateLegacyLocalStorage(server(), user, scope).then(() => gen === sessionGen ? hydrateOutbox(user) : []).then(() => gen === sessionGen && runSync())
  const onOnline = () => { setOfflineState(false); runSync() }
  const onOffline = () => setOfflineState(true)
  const onVisible = () => { if (document.visibilityState === "visible") runSync() }
  window.addEventListener("online", onOnline)
  window.addEventListener("offline", onOffline)
  document.addEventListener("visibilitychange", onVisible)
  const timer = window.setInterval(() => { if (currentSnapshot.pendingCount > 0 && navigator.onLine) void flushOutbox(user, onApplied) }, 30_000)
  return () => {
    window.clearInterval(timer)
    window.removeEventListener("online", onOnline)
    window.removeEventListener("offline", onOffline)
    document.removeEventListener("visibilitychange", onVisible)
    if (activeClient === queryClient) {
      activeClient = null
      rawSnapshots.clear()
      setSnapshotOverlay(null)
    }
  }
}
