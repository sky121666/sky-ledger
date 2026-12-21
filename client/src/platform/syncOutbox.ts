import type { OutboxItem, OutboxPayload, SyncOpResult, Transaction } from "@/types/api"
import { deleteOutboxItem, putOutboxItem } from "./offlineStore"

let seq = 0

export function makeOpId(): string {
  seq += 1
  return `op_${Date.now()}_${seq}_${Math.random().toString(36).slice(2, 7)}`
}

export function nextTempId(): number {
  seq += 1
  return -(Date.now() * 100 + (seq % 100))
}

export async function migrateLegacyLocalStorage(serverOrigin: string, user: number, scope: string): Promise<void> {
  const start = `ledger:${serverOrigin}:${user}:`
  const keys = Object.keys(localStorage).filter((k) => k.startsWith(start))
  for (const key of keys) {
    const raw = localStorage.getItem(key)
    if (!raw) {
      localStorage.removeItem(key)
      continue
    }
    let payload: OutboxPayload
    try {
      payload = JSON.parse(raw) as OutboxPayload
    } catch {
      localStorage.removeItem(key)
      continue
    }
    await putOutboxItem(scope, {
      op_id: makeOpId(),
      rev: 1,
      action: "create",
      temp_id: nextTempId(),
      client_key: key.slice(start.length),
      payload,
      status: "pending",
      created_at: new Date().toISOString(),
    })
    localStorage.removeItem(key)
  }
}

export async function coalesceCreate(
  scope: string,
  items: OutboxItem[],
  clientKey: string,
  payload: OutboxPayload,
  meta?: OutboxItem["meta"],
): Promise<OutboxItem[]> {
  const item: OutboxItem = {
    op_id: makeOpId(),
    rev: 1,
    action: "create",
    temp_id: nextTempId(),
    client_key: clientKey,
    payload: { ...payload, client_key: clientKey },
    meta,
    status: "pending",
    created_at: new Date().toISOString(),
  }
  await putOutboxItem(scope, item)
  return [...items, item]
}

export async function coalesceUpdate(
  scope: string,
  items: OutboxItem[],
  targetId: number,
  payload: OutboxPayload,
  baseUpdatedAt?: string,
  meta?: OutboxItem["meta"],
): Promise<{ next: OutboxItem[]; message: string }> {
  if (targetId < 0) {
    const existing = items.find((i) => i.action === "create" && i.temp_id === targetId)
    if (existing) {
      const updated: OutboxItem = {
        ...existing,
        op_id: existing.status === "pending" ? existing.op_id : makeOpId(),
        rev: (existing.rev ?? 0) + 1,
        payload: { ...payload, client_key: existing.client_key },
        meta: { ...existing.meta, ...meta, prev_tx: existing.meta?.prev_tx },
        status: "pending",
        message: undefined,
      }
      await putOutboxItem(scope, updated)
      return { next: items.map((c) => (c.op_id === existing.op_id ? updated : c)), message: "已更新待同步记录" }
    }
  }
  const existing = items.find((i) => i.action === "update" && i.transaction_id === targetId)
  if (existing) {
    const base = existing.status === "conflict" && existing.server_transaction?.updated_at
      ? existing.server_transaction.updated_at
      : existing.base_updated_at || baseUpdatedAt
    const updated: OutboxItem = {
      ...existing,
      op_id: existing.status === "pending" ? existing.op_id : makeOpId(),
      rev: (existing.rev ?? 0) + 1,
      payload,
      base_updated_at: base,
      force: false,
      meta: { ...existing.meta, ...meta, prev_tx: existing.meta?.prev_tx ?? meta?.prev_tx },
      status: "pending",
      message: undefined,
      server_transaction: undefined,
    }
    await putOutboxItem(scope, updated)
    return { next: items.map((c) => (c.op_id === existing.op_id ? updated : c)), message: "已更新待同步修改" }
  }
  const item: OutboxItem = {
    op_id: makeOpId(),
    rev: 1,
    action: "update",
    transaction_id: targetId,
    base_updated_at: baseUpdatedAt,
    payload,
    meta,
    status: "pending",
    created_at: new Date().toISOString(),
  }
  await putOutboxItem(scope, item)
  return { next: [...items, item], message: "已离线暂存修改，联网后同步" }
}

export async function coalesceDelete(
  scope: string,
  items: OutboxItem[],
  targetId: number,
  baseUpdatedAt?: string,
  prevTx?: Transaction,
): Promise<{ next: OutboxItem[]; message: string }> {
  if (targetId < 0) {
    const existing = items.find((i) => i.action === "create" && i.temp_id === targetId)
    if (existing) {
      await deleteOutboxItem(scope, existing.op_id)
      return { next: items.filter((c) => c.op_id !== existing.op_id), message: "已取消待同步记录" }
    }
    return { next: items, message: "已取消待同步记录" }
  }
  const pendingUpd = items.find((i) => i.action === "update" && i.transaction_id === targetId)
  const keptBase = pendingUpd?.base_updated_at || baseUpdatedAt
  const origPrevTx = pendingUpd?.meta?.prev_tx ?? prevTx
  let next = items
  if (pendingUpd) {
    await deleteOutboxItem(scope, pendingUpd.op_id)
    next = next.filter((c) => c.op_id !== pendingUpd.op_id)
  }
  if (next.some((i) => i.action === "delete" && i.transaction_id === targetId)) {
    return { next, message: "已标记待删除" }
  }
  const item: OutboxItem = {
    op_id: makeOpId(),
    rev: 1,
    action: "delete",
    transaction_id: targetId,
    base_updated_at: keptBase,
    meta: origPrevTx ? { prev_tx: origPrevTx } : undefined,
    status: "pending",
    created_at: new Date().toISOString(),
  }
  await putOutboxItem(scope, item)
  return { next: [...next, item], message: "已离线标记删除，联网后同步" }
}

export function reconcileAppliedItem(sent: OutboxItem, current: OutboxItem, result: SyncOpResult): OutboxItem | null {
  if ((current.rev ?? 0) === (sent.rev ?? 0)) return null
  if (sent.action === "create" && result.transaction?.id) {
    return {
      ...current,
      action: "update",
      temp_id: undefined,
      transaction_id: result.transaction.id,
      base_updated_at: result.transaction.updated_at,
      meta: { ...current.meta, prev_tx: result.transaction },
      status: "pending",
      message: undefined,
    }
  }
  if (sent.action === "update") {
    return {
      ...current,
      base_updated_at: result.transaction?.updated_at ?? current.base_updated_at,
      meta: result.transaction ? { ...current.meta, prev_tx: result.transaction } : current.meta,
      status: "pending",
      message: undefined,
    }
  }
  return current
}
