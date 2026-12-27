import { bookScope, currentBook, isBookMember, principalId, queuedBookId, sessionCurrent, sessionVersion } from "./bookSession"
import { isLocalGoRuntime } from "./offlineRoutes"
import type { OutboxItem } from "@/types/api"

const DB_NAME = "sky_ledger_offline_v2"
const SNAPSHOT_STORE = "snapshots"
const OUTBOX_STORE = "outbox"

interface SnapshotRecord {
  key: string
  scope: string
  path: string
  data: unknown
  updated_at: string
}

interface OutboxRecord extends OutboxItem {
  key: string
  scope: string
}

const memorySnapshots = new Map<string, SnapshotRecord>()
const generations = new Map<string, number>()
let dbPromise: Promise<IDBDatabase> | undefined

export class OfflineStorageError extends Error {
  constructor(cause: unknown) {
    const quota = (cause as DOMException | null)?.name === "QuotaExceededError"
    super(quota ? "本机存储空间不足，无法保存。请释放空间或联网后重试" : "本机存储不可用，无法保存。请允许本机存储或联网后重试", { cause })
  }
}

function openOfflineDB(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") throw new OfflineStorageError(null)
  if (dbPromise) return dbPromise
  const opening = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    let blocked = false
    req.onupgradeneeded = () => {
      const db = req.result
      for (const name of [SNAPSHOT_STORE, OUTBOX_STORE]) {
        if (!db.objectStoreNames.contains(name)) {
          db.createObjectStore(name, { keyPath: "key" }).createIndex("scope", "scope")
        }
      }
    }
    req.onerror = () => reject(req.error)
    req.onblocked = () => { blocked = true; reject() }
    req.onsuccess = () => {
      const db = req.result
      if (blocked) return db.close()
      const reset = () => { if (dbPromise === opening) dbPromise = undefined }
      db.onversionchange = () => { reset(); db.close() }
      db.onclose = reset
      resolve(db)
    }
  })
  dbPromise = opening
  void opening.catch(() => { if (dbPromise === opening) dbPromise = undefined })
  return opening
}

function keyOf(scope: string, id: string): string {
  return `${scope}::${id}`
}

type Run<T> = (store: IDBObjectStore, result: (value: T) => void, abort: (reason: unknown) => void) => void

async function transaction<T>(name: string, mode: IDBTransactionMode, run: Run<T>): Promise<T> {
  let db: IDBDatabase
  try {
    db = await openOfflineDB()
  } catch (error) {
    throw new OfflineStorageError(error)
  }
  return new Promise<T>((resolve, reject) => {
    let tx: IDBTransaction
    let value: T
    const abort = (error: unknown) => {
      try { tx?.abort() } catch { /* 事务已结束 */ }
      reject(error instanceof Error && !(error instanceof DOMException) ? error : new OfflineStorageError(error))
    }
    try {
      tx = db.transaction(name, mode)
      // 请求成功后仍可能因配额、磁盘错误等回滚。只在整个事务提交后公布结果。
      tx.oncomplete = () => resolve(value)
      tx.onabort = () => reject(new OfflineStorageError(tx.error))
      tx.onerror = (event) => abort(new OfflineStorageError((event?.target as IDBRequest)?.error ?? tx.error))
      run(tx.objectStore(name), (next) => { value = next }, abort)
    } catch (error) {
      if ((error as Error).name === "InvalidStateError") dbPromise = undefined
      abort(new OfflineStorageError(error))
    }
  })
}

function request<T>(name: string, mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>) {
  return transaction<T>(name, mode, (store, result, abort) => {
    const req = fn(store)
    req.onsuccess = () => result(req.result)
    req.onerror = () => abort(new OfflineStorageError(req.error))
  })
}

export function buildScope(serverOrigin: string, userId: number | "auth"): string {
  return bookScope(serverOrigin, userId)
}

// GET 快照允许仅在本次会话中复用，绝不能作为已保存离线操作的依据。
export async function putSnapshot(scope: string, path: string, data: unknown): Promise<void> {
  if (isLocalGoRuntime()) return
  const rec = { key: keyOf(scope, path), scope, path, data, updated_at: new Date().toISOString() }
  memorySnapshots.set(rec.key, rec)
  await request(SNAPSHOT_STORE, "readwrite", (store) => store.put(rec)).catch(() => undefined)
}

export async function getSnapshot<T = unknown>(scope: string, path: string): Promise<T | undefined> {
  if (isLocalGoRuntime()) return undefined
  const generation = snapshotGeneration(scope)
  const k = keyOf(scope, path)
  const mem = memorySnapshots.get(k)
  if (mem) return mem.data as T
  const rec = await request<SnapshotRecord | undefined>(SNAPSHOT_STORE, "readonly", (store) => store.get(k)).catch(() => undefined)
  if (generation !== snapshotGeneration(scope)) return undefined
  // 冷读期间可能已保存新偏好，旧事务不能覆盖新值。
  const latest = memorySnapshots.get(k)
  if (latest) return latest.data as T
  if (rec) memorySnapshots.set(k, rec)
  return rec?.data as T | undefined
}

export function snapshotGeneration(scope: string): number {
  return generations.get(scope) ?? 0
}

export async function clearScopeSnapshots(scope: string): Promise<void> {
  generations.set(scope, snapshotGeneration(scope) + 1)
  for (const [key, record] of memorySnapshots) {
    if (record.scope === scope) memorySnapshots.delete(key)
  }
  await transaction<void>(SNAPSHOT_STORE, "readwrite", (store, result, abort) => {
    const read = store.index("scope").getAllKeys(scope)
    read.onerror = () => abort(new OfflineStorageError(read.error))
    read.onsuccess = () => {
      try {
        for (const key of read.result) store.delete(key)
        result()
      } catch (error) {
        abort(error)
      }
    }
  })
}

export async function deleteSnapshot(scope: string, path: string): Promise<void> {
  generations.set(scope, snapshotGeneration(scope) + 1)
  const k = keyOf(scope, path)
  memorySnapshots.delete(k)
  await request(SNAPSHOT_STORE, "readwrite", (store) => store.delete(k)).catch(() => undefined)
}

function asItems(rows: OutboxRecord[]): OutboxItem[] {
  return rows.sort((a, b) => a.created_at.localeCompare(b.created_at) || a.op_id.localeCompare(b.op_id))
    .map(({ key: _k, scope: _s, ...item }) => item)
}

export async function listOutbox(scope: string): Promise<OutboxItem[]> {
  if (isLocalGoRuntime()) return []
  const rows = await request<OutboxRecord[]>(OUTBOX_STORE, "readonly", (store) => store.index("scope").getAll(scope))
  return asItems(rows)
}

// 仅遍历去重后的索引键，不读取其他账本的交易、金额或冲突详情。
export async function otherQueuedBooks(): Promise<string[]> {
  if (isLocalGoRuntime() || !principalId() || isBookMember() || !sessionCurrent()) return []
  const version = sessionVersion()
  const ids = new Set<string>()
  const remember = (id?: string) => { if (id && id !== currentBook().id) ids.add(id) }
  try {
    for (const key of Object.keys(localStorage)) remember(queuedBookId(key, true))
  } catch { /* 旧版本地存储不可用，继续核对 IndexedDB */ }
  await transaction<void>(OUTBOX_STORE, "readonly", (store, result, abort) => {
    const read = store.index("scope").openKeyCursor(null, "nextunique")
    read.onerror = () => abort(new OfflineStorageError(read.error))
    read.onsuccess = () => {
      const cursor = read.result
      if (!cursor) return result()
      if (typeof cursor.key === "string") remember(queuedBookId(cursor.key))
      cursor.continue()
    }
  }).catch(() => undefined) // 当前账本的同步状态单独报告本机存储故障。
  return sessionCurrent() && sessionVersion() === version ? [...ids] : []
}

// 同一对象仓库的读写事务由 IndexedDB 串行执行，包括其他标签页发起的写入。
// 合并、替换操作 ID 和删除都基于事务内最新的队列，任一步失败则整体回滚。
export function mutateOutbox(scope: string, change: (items: OutboxItem[]) => OutboxItem[]): Promise<OutboxItem[]> {
  if (isLocalGoRuntime()) return Promise.resolve([])
  return transaction(OUTBOX_STORE, "readwrite", (store, result, abort) => {
    const read = store.index("scope").getAll(scope)
    read.onerror = () => abort(new OfflineStorageError(read.error))
    read.onsuccess = () => {
      try {
        const items = asItems(read.result)
        const next = change(items)
        const kept = new Set(next.map((item) => item.op_id))
        const original = new Set(items)
        const watch = (req: IDBRequest) => { req.onerror = () => abort(new OfflineStorageError(req.error)) }
        for (const item of items) {
          if (!kept.has(item.op_id)) watch(store.delete(keyOf(scope, item.op_id)))
        }
        for (const item of next) {
          if (!original.has(item)) watch(store.put({ ...item, scope, key: keyOf(scope, item.op_id) }))
        }
        result(next)
      } catch (error) {
        abort(error)
      }
    }
  })
}

export async function putOutboxItem(scope: string, item: OutboxItem): Promise<void> {
  if (isLocalGoRuntime()) return
  await request(OUTBOX_STORE, "readwrite", (store) => store.put({ ...item, key: keyOf(scope, item.op_id), scope }))
}

export async function deleteOutboxItem(scope: string, opId: string): Promise<void> {
  if (isLocalGoRuntime()) return
  await request(OUTBOX_STORE, "readwrite", (store) => store.delete(keyOf(scope, opId)))
}

export function resetMemoryOfflineStore(): void {
  memorySnapshots.clear()
  generations.clear()
  void dbPromise?.then((db) => db.close(), () => undefined)
  dbPromise = undefined
}
