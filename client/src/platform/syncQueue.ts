import type { QueryClient } from "@tanstack/react-query"
import type { OutboxItem, OutboxPayload, SyncOp, SyncOpResult, Transaction } from "@/types/api"
import { isBookMember, sessionVersion } from "./bookSession"
import { api, getActiveSyncUser, isOffline, server, setActiveSyncUser, setOfflineState, setSnapshotOverlay } from "./bridge"
import { buildScope, OfflineStorageError } from "./offlineStore"
import { isLocalGoRuntime, isLocalLoopback, networkUnavailable, recoverMobileNetwork } from "./offlineRoutes"
import { canForceConflict, coalesceCreate, coalesceDelete, coalesceUpdate, migrateLegacyLocalStorage, prepareUploads, reconcileUploads, retryReviewedConflict } from "./syncOutbox"
import { isReplacingLedger, writeLedger } from "./syncGate"
import { clearSnapshots, overlaySnapshot } from "./syncSnapshots"
import {
  clearLedgerSnapshots, clearSyncMemory, commitOutbox, emit, ensureNetworkListener,
  getSyncStatus, hydrateOutbox, syncStore, useSyncStatus, withLedgerReplacement,
  type SyncFlushResult, type SyncStatus,
} from "./syncState"

export {
  canForceConflict, clearLedgerSnapshots, clearSyncMemory, getSyncStatus, hydrateOutbox,
  useSyncStatus, withLedgerReplacement, type SyncFlushResult, type SyncStatus,
}

const LOCAL_GO_OUTBOX_GUARD = "本地核心模式由本地数据库直接处理，不写入前端离线队列"

export async function enqueueOutboxCreate(user: number, clientKey: string, payload: OutboxPayload, meta?: OutboxItem["meta"]): Promise<string> {
  if (isLocalGoRuntime()) throw Error(LOCAL_GO_OUTBOX_GUARD)
  const key = `${buildScope(server(), user)}::${clientKey}`
  const submitted = syncStore.unconfirmedCreates.get(key)
  try {
    await commitOutbox(user, (items) => coalesceCreate(items, clientKey, payload, meta, submitted))
    syncStore.unconfirmedCreates.delete(key)
  } catch (error) {
    if (!submitted || !(error instanceof OfflineStorageError)) throw error
    throw Error(`无法确认服务器是否已入账。${error.message}，请勿另建同一笔记录`, { cause: error })
  }
  return "已存本机，联网后自动同步"
}

export async function enqueueOutboxUpdate(user: number, targetId: number, payload: OutboxPayload, baseUpdatedAt?: string, meta?: OutboxItem["meta"]): Promise<string> {
  if (isLocalGoRuntime()) throw Error(LOCAL_GO_OUTBOX_GUARD)
  await commitOutbox(user, (items) => coalesceUpdate(items, targetId, payload, baseUpdatedAt, meta))
  return "修改已存本机，待同步"
}

export async function enqueueOutboxDelete(user: number, targetId: number, baseUpdatedAt?: string, prevTx?: Transaction): Promise<string> {
  if (isLocalGoRuntime()) throw Error(LOCAL_GO_OUTBOX_GUARD)
  await commitOutbox(user, (items) => coalesceDelete(items, targetId, baseUpdatedAt, prevTx))
  return targetId < 0 ? "已取消待同步记录" : "删除操作已存本机，待同步"
}

export function saveTransactionOfflineAware(args: { user: number; editId?: number; baseUpdatedAt?: string; clientKey: string; body: OutboxPayload; meta?: OutboxItem["meta"] }): Promise<unknown> {
  return writeLedger(async () => {
    const { user, editId, baseUpdatedAt, clientKey, body, meta } = args
    if (isLocalGoRuntime()) {
      if (editId) return api(`transactions/${editId}`, "PUT", body, undefined, baseUpdatedAt ? { "If-Unmodified-Since": baseUpdatedAt } : undefined)
      return api("transactions", "POST", body, clientKey)
    }
    const key = `${buildScope(server(), user)}::${clientKey}`
    const gen = syncStore.sessionGen
    const saveLocal = () => editId ? enqueueOutboxUpdate(user, editId, body, baseUpdatedAt, meta) : enqueueOutboxCreate(user, clientKey, body, meta)
    // 继续编辑已排队的记录时，沿用同一条队列，避免在线成功后误删并发写入的新版本。
    const unconfirmed = syncStore.unconfirmedCreates.get(key)
    if (unconfirmed && JSON.stringify(unconfirmed) !== JSON.stringify(body)) return saveLocal()
    if ((!isLocalLoopback() && isOffline()) || (editId && (editId < 0 || syncStore.itemsCache.some((i) => i.transaction_id === editId)))) return saveLocal()
    try {
      if (editId) return await api(`transactions/${editId}`, "PUT", body, undefined, baseUpdatedAt ? { "If-Unmodified-Since": baseUpdatedAt } : undefined)
      const saved = await api("transactions", "POST", body, clientKey)
      syncStore.unconfirmedCreates.delete(key)
      return saved
    } catch (err) {
      if (!(err instanceof TypeError) || gen !== syncStore.sessionGen) throw err
      if (!editId && !syncStore.unconfirmedCreates.has(key)) syncStore.unconfirmedCreates.set(key, body)
      return saveLocal()
    }
  })
}

export async function deleteTransactionOfflineAware(user: number, id: number, baseUpdatedAt?: string, prevTx?: Transaction): Promise<string> {
  return writeLedger(async () => {
    if (isLocalGoRuntime()) {
      await api(`transactions/${id}`, "DELETE", undefined, undefined, baseUpdatedAt ? { "If-Unmodified-Since": baseUpdatedAt } : undefined)
      return "已删除"
    }
    const gen = syncStore.sessionGen
    if (id < 0 || (!isLocalLoopback() && isOffline()) || syncStore.itemsCache.some((i) => i.transaction_id === id)) return enqueueOutboxDelete(user, id, baseUpdatedAt, prevTx)
    try {
      await api(`transactions/${id}`, "DELETE", undefined, undefined, baseUpdatedAt ? { "If-Unmodified-Since": baseUpdatedAt } : undefined)
      return "已删除"
    } catch (err) {
      if (!(err instanceof TypeError) || gen !== syncStore.sessionGen || !isOffline()) throw err
      return enqueueOutboxDelete(user, id, baseUpdatedAt, prevTx)
    }
  })
}

export function flushOutbox(user: number, onApplied?: () => Promise<unknown> | void): Promise<SyncFlushResult> {
  if (isLocalGoRuntime()) return Promise.resolve({ applied: 0, conflicts: 0, failed: false })
  if (isReplacingLedger()) return Promise.resolve({ applied: 0, conflicts: 0, failed: true, message: "正在替换账本，暂时无法同步" })
  if (syncStore.inFlight) return syncStore.inFlight
  const gen = syncStore.sessionGen, version = sessionVersion()
  const current = () => gen === syncStore.sessionGen && version === sessionVersion()
  syncStore.inFlight = (async () => {
    let applied = 0
    let conflicts = 0
    let refresh = false
    const attempted = new Set<string>()
    syncStore.syncing = true
    emit()
    try {
      for (let round = 0; round < 10 && current(); round++) {
        const operations: SyncOp[] = []
        await commitOutbox(user, (items) => prepareUploads(items, operations, attempted))
        if (!current() || !operations.length) break
        const res = (await api("transactions/sync", "POST", { operations })) as { results: SyncOpResult[] }
        if (!current()) break
        const byOp = new Map(res.results.map((r) => [r.op_id, r]))
        if (operations.some((op) => !byOp.has(op.op_id))) throw Error("同步结果不完整，请重试")
        const rows = await commitOutbox(user, (items) => reconcileUploads(items, byOp))
        const blocked = new Set(rows.filter((item) => item.status === "conflict").map((item) => item.op_id))
        for (const { op_id, status } of res.results) {
          const acknowledged = status === "applied" || status === "duplicate_ignored"
          refresh ||= acknowledged
          if (acknowledged && !blocked.has(op_id)) applied++
          else conflicts++
        }
        if (!syncStore.itemsCache.some((i) => i.status === "pending")) break
      }
      if (refresh && current()) await onApplied?.()
      return { applied, conflicts, failed: false }
    } catch (err) {
      if (current() && err instanceof TypeError) setOfflineState(true)
      return { applied, conflicts, failed: true, message: err instanceof OfflineStorageError ? err.message : "同步失败，请稍后重试" }
    } finally {
      if (gen === syncStore.sessionGen) {
        syncStore.syncing = false
        emit()
      }
    }
  })().finally(() => { if (gen === syncStore.sessionGen) syncStore.inFlight = null })
  return syncStore.inFlight
}

export async function resolveOutboxConflict(user: number, opId: string, action: "force" | "discard", onApplied?: () => Promise<unknown> | void): Promise<void> {
  const gen = syncStore.sessionGen
  await commitOutbox(user, (items) => {
    const existing = items.find((i) => i.op_id === opId)
    if (!existing || existing.status === "pending") throw Error("该操作已变更，无法继续处理，请刷新")
    if (action === "discard") return items.filter((cur) => cur !== existing)
    const next = retryReviewedConflict(existing)
    return items.map((cur) => cur === existing ? next : cur)
  })
  if (gen !== syncStore.sessionGen) return
  if (action === "discard") {
    await onApplied?.()
    return
  }
  const res = await flushOutbox(user, onApplied)
  if (res.failed) throw Error(res.message)
}

export function ensureSnapshotOverlay(): void {
  ensureNetworkListener()
  if (isLocalGoRuntime()) {
    setSnapshotOverlay(null)
    return
  }
  setSnapshotOverlay((path, raw) => overlaySnapshot(path, raw, syncStore.itemsCache, syncStore.activeClient))
}

export function startSyncLoop(
  user: number,
  queryClient: QueryClient,
  onApplied: () => Promise<unknown>,
  onAfterOnline?: () => Promise<unknown> | void,
): () => void {
  if (isLocalGoRuntime()) {
    ensureNetworkListener()
    if (syncStore.activeUser > 0 && syncStore.activeUser !== user) clearSyncMemory()
    syncStore.activeUser = user
    syncStore.activeClient = queryClient
    setActiveSyncUser(user)
    setOfflineState(false)
    clearSnapshots()
    setSnapshotOverlay(null)
    return () => {
      if (syncStore.activeClient === queryClient) syncStore.activeClient = null
    }
  }
  ensureSnapshotOverlay()
  if (syncStore.activeUser > 0 && syncStore.activeUser !== user) clearSyncMemory()
  syncStore.activeUser = user
  syncStore.activeClient = queryClient
  setActiveSyncUser(user)
  const gen = syncStore.sessionGen, version = sessionVersion()
  const scope = buildScope(server(), user)
  const current = () => gen === syncStore.sessionGen && version === sessionVersion() && syncStore.activeClient === queryClient && getActiveSyncUser() === user
  const runSync = (after?: () => Promise<unknown> | void) => {
    if (!current() || networkUnavailable()) return
    if (isBookMember()) {
      void after?.()
      return
    }
    void flushOutbox(user, onApplied).then((res) => {
      if (!res.failed && current()) void after?.()
    })
  }
  void writeLedger(() => migrateLegacyLocalStorage(server(), user, scope)).catch(() => undefined)
    .then(() => current() ? hydrateOutbox(user) : [])
    .then((items) => { if (items.length) runSync() })
  const onOnline = () => { if (!isLocalLoopback()) setOfflineState(false); queueMicrotask(() => runSync(onAfterOnline)) }
  const onOffline = () => { if (!isLocalLoopback()) setOfflineState(true) }
  const onVisible = () => {
    if (document.visibilityState !== "visible" || !current() || isReplacingLedger()) return
    if (recoverMobileNetwork(user)) setOfflineState(false)
    runSync()
  }
  window.addEventListener("online", onOnline)
  window.addEventListener("offline", onOffline)
  document.addEventListener("visibilitychange", onVisible)
  const timer = window.setInterval(() => { if (syncStore.currentSnapshot.pendingCount > 0) runSync() }, 30_000)
  return () => {
    window.clearInterval(timer)
    window.removeEventListener("online", onOnline)
    window.removeEventListener("offline", onOffline)
    document.removeEventListener("visibilitychange", onVisible)
    if (syncStore.activeClient === queryClient) {
      syncStore.activeClient = null
      clearSnapshots()
      setSnapshotOverlay(null)
    }
  }
}
