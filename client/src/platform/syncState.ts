import { useSyncExternalStore } from "react"
import type { QueryClient } from "@tanstack/react-query"
import type { OutboxItem, OutboxPayload } from "@/types/api"
import { assertSession, isBookMember, principalId, sessionVersion } from "./bookSession"
import { isOffline, onNetworkStateChange, server } from "./bridge"
import { buildScope, listOutbox, mutateOutbox, OfflineStorageError } from "./offlineStore"
import { isLocalGoRuntime } from "./offlineRoutes"
import { replaceLedger, writeLedger } from "./syncGate"
import { clearSnapshots, refreshSnapshots } from "./syncSnapshots"

export interface SyncStatus {
  offline: boolean
  syncing: boolean
  pendingCount: number
  conflictCount: number
  items: OutboxItem[]
  storageError?: string
}

export interface SyncFlushResult {
  applied: number
  conflicts: number
  failed: boolean
  message?: string
}

const listeners = new Set<() => void>()

export const syncStore = {
  // 请求丢失响应且本机写入也失败时，仅为原表单重试保留请求内容，不计入已保存或待同步。
  unconfirmedCreates: new Map<string, OutboxPayload>(),
  itemsCache: [] as OutboxItem[],
  storageError: undefined as string | undefined,
  syncing: false,
  networkSubscribed: false,
  inFlight: null as Promise<SyncFlushResult> | null,
  activeClient: null as QueryClient | null,
  activeUser: 0,
  sessionGen: 0,
  currentSnapshot: { offline: false, syncing: false, pendingCount: 0, conflictCount: 0, items: [] } as SyncStatus,
}

export function ensureNetworkListener() {
  if (syncStore.networkSubscribed) return
  syncStore.networkSubscribed = true
  onNetworkStateChange(emit)
  if (syncStore.currentSnapshot.offline !== isOffline()) {
    syncStore.currentSnapshot = { ...syncStore.currentSnapshot, offline: isOffline() }
  }
}

export function emit() {
  syncStore.currentSnapshot = {
    offline: isOffline(),
    syncing: syncStore.syncing,
    storageError: syncStore.storageError,
    pendingCount: syncStore.itemsCache.filter((i) => i.status === "pending").length,
    conflictCount: syncStore.itemsCache.filter((i) => i.status !== "pending").length,
    items: syncStore.itemsCache,
  }
  listeners.forEach((fn) => fn())
}

export function clearLedgerSnapshots() {
  syncStore.unconfirmedCreates.clear()
  clearSnapshots()
}

export function getSyncStatus(): SyncStatus {
  return { ...syncStore.currentSnapshot, offline: isOffline() }
}

export async function withLedgerReplacement<T>(action: () => Promise<T>): Promise<T> {
  if (syncStore.inFlight || syncStore.itemsCache.length || syncStore.unconfirmedCreates.size) {
    throw Error("本机有尚未完成的同步操作，无法替换账本")
  }
  return replaceLedger(action)
}

export function clearSyncMemory(): void {
  syncStore.sessionGen += 1
  syncStore.itemsCache = []
  syncStore.activeUser = 0
  syncStore.storageError = undefined
  syncStore.inFlight = null
  syncStore.syncing = false
  clearLedgerSnapshots()
  emit()
}

export function useSyncStatus(): SyncStatus {
  ensureNetworkListener()
  return useSyncExternalStore(
    (cb) => { listeners.add(cb); return () => listeners.delete(cb) },
    () => syncStore.currentSnapshot,
    () => syncStore.currentSnapshot,
  )
}

export async function commitOutbox(user: number, change?: (items: OutboxItem[]) => OutboxItem[]): Promise<OutboxItem[]> {
  if (isLocalGoRuntime()) return []
  const gen = syncStore.sessionGen
  const version = sessionVersion()
  const scope = buildScope(server(), user)
  assertSession()
  if (isBookMember()) throw Error("家庭成员需联网记账")
  if ((principalId() && principalId() !== user) || (syncStore.activeUser && syncStore.activeUser !== user)) {
    throw Error("当前用户已变更，无法操作其他账本")
  }
  let rows: OutboxItem[]
  try {
    rows = await (change ? writeLedger(() => mutateOutbox(scope, change)) : listOutbox(scope))
  } catch (error) {
    if (gen === syncStore.sessionGen && error instanceof OfflineStorageError) {
      syncStore.storageError = error.message
      emit()
    }
    throw error
  }
  if (gen !== syncStore.sessionGen || version !== sessionVersion()) return []
  syncStore.itemsCache = rows
  syncStore.storageError = undefined
  emit()
  refreshSnapshots(syncStore.activeClient, rows)
  return rows
}

export async function hydrateOutbox(user: number): Promise<OutboxItem[]> {
  if (isLocalGoRuntime()) return []
  try {
    return await commitOutbox(user)
  } catch (error) {
    if (!(error instanceof OfflineStorageError)) throw error
    return syncStore.itemsCache
  }
}
