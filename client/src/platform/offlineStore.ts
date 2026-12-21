import type { OutboxItem } from "@/types/api"

const DB_NAME = "sky_ledger_offline_v2"
const DB_VERSION = 1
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
const memoryOutbox = new Map<string, OutboxRecord>()
const deletedOutboxKeys = new Set<string>()
let dbPromise: Promise<IDBDatabase | null> | null = null

function openOfflineDB(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null)
  if (dbPromise) return dbPromise
  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains(SNAPSHOT_STORE)) {
          const store = db.createObjectStore(SNAPSHOT_STORE, { keyPath: "key" })
          store.createIndex("scope", "scope", { unique: false })
        }
        if (!db.objectStoreNames.contains(OUTBOX_STORE)) {
          const store = db.createObjectStore(OUTBOX_STORE, { keyPath: "key" })
          store.createIndex("scope", "scope", { unique: false })
        }
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
      req.onblocked = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
  return dbPromise
}

function keyOf(scope: string, id: string): string {
  return `${scope}::${id}`
}

function idbRun<T>(storeName: string, mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  return openOfflineDB().then((db) => {
    if (!db) return undefined
    return new Promise<T | undefined>((resolve) => {
      try {
        const tx = db.transaction(storeName, mode)
        const req = fn(tx.objectStore(storeName))
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => resolve(undefined)
      } catch {
        resolve(undefined)
      }
    })
  })
}

export function buildScope(serverOrigin: string, userId: number | "auth"): string {
  return `${serverOrigin || "web"}:${userId}`
}

export async function putSnapshot(scope: string, path: string, data: unknown): Promise<void> {
  const rec: SnapshotRecord = {
    key: keyOf(scope, path),
    scope,
    path,
    data,
    updated_at: new Date().toISOString(),
  }
  memorySnapshots.set(rec.key, rec)
  await idbRun(SNAPSHOT_STORE, "readwrite", (store) => store.put(rec))
}

export async function getSnapshot<T = unknown>(scope: string, path: string): Promise<T | undefined> {
  const k = keyOf(scope, path)
  const mem = memorySnapshots.get(k)
  if (mem) return mem.data as T
  const rec = await idbRun<SnapshotRecord | undefined>(SNAPSHOT_STORE, "readonly", (store) => store.get(k))
  if (rec) {
    memorySnapshots.set(k, rec)
    return rec.data as T
  }
  return undefined
}

export async function deleteSnapshot(scope: string, path: string): Promise<void> {
  const k = keyOf(scope, path)
  memorySnapshots.delete(k)
  await idbRun(SNAPSHOT_STORE, "readwrite", (store) => store.delete(k))
}

export async function listOutbox(scope: string): Promise<OutboxItem[]> {
  const db = await openOfflineDB()
  let rows: OutboxRecord[] = []
  if (db) {
    rows =
      (await new Promise<OutboxRecord[]>((resolve) => {
        try {
          const tx = db.transaction(OUTBOX_STORE, "readonly")
          const req = tx.objectStore(OUTBOX_STORE).index("scope").getAll(scope)
          req.onsuccess = () => resolve((req.result as OutboxRecord[]) ?? [])
          req.onerror = () => resolve([])
        } catch {
          resolve([])
        }
      })) ?? []
  }
  const merged = new Map<string, OutboxRecord>()
  for (const row of rows) {
    if (!deletedOutboxKeys.has(row.key)) merged.set(row.key, row)
  }
  for (const [k, row] of memoryOutbox.entries()) {
    if (row.scope === scope && !deletedOutboxKeys.has(k)) merged.set(k, row)
  }
  return Array.from(merged.values())
    .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.op_id.localeCompare(b.op_id))
    .map(({ key: _k, scope: _s, ...item }) => item)
}

export async function putOutboxItem(scope: string, item: OutboxItem): Promise<void> {
  const rec: OutboxRecord = { ...item, key: keyOf(scope, item.op_id), scope }
  deletedOutboxKeys.delete(rec.key)
  memoryOutbox.set(rec.key, rec)
  await idbRun(OUTBOX_STORE, "readwrite", (store) => store.put(rec))
}

export async function deleteOutboxItem(scope: string, opId: string): Promise<void> {
  const k = keyOf(scope, opId)
  deletedOutboxKeys.add(k)
  memoryOutbox.delete(k)
  await idbRun(OUTBOX_STORE, "readwrite", (store) => store.delete(k))
}

export function resetMemoryOfflineStore(): void {
  memorySnapshots.clear()
  memoryOutbox.clear()
  deletedOutboxKeys.clear()
}
