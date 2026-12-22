import { legacyPrefix } from "./bookSession"
import type { OutboxItem, OutboxPayload, SyncOp, SyncOpResult, Transaction } from "@/types/api"
import { mutateOutbox } from "./offlineStore"

// 首次发送前冻结请求。若服务端已提交但响应丢失，必须以相同的 ID 和请求内容重试。
type Entry = OutboxItem & { upload?: { rev: number; operation: SyncOp }; replayConflict?: true }

let seq = 0

export function makeOpId(): string {
  return `op_${Date.now()}_${++seq}_${Math.random().toString(36).slice(2, 7)}`
}

function nextTempId(items: Entry[]): number {
  let id = -(Date.now() * 100 + (++seq % 100))
  while (items.some((item) => item.temp_id === id)) id--
  return id
}

export async function migrateLegacyLocalStorage(serverOrigin: string, user: number, scope: string): Promise<void> {
  const start = legacyPrefix(serverOrigin, user)
  const keys = Object.keys(localStorage).filter((k) => k.startsWith(start))
  for (const key of keys) {
    const raw = localStorage.getItem(key)
    if (!raw) continue
    let payload: OutboxPayload
    try {
      payload = JSON.parse(raw) as OutboxPayload
    } catch {
      continue
    }
    // 旧版在 POST 报网络错误后才写入本机，迁移时保留可能已经入账的原始请求。
    await mutateOutbox(scope, (items) => coalesceCreate(items, key.slice(start.length), payload, undefined, payload))
    localStorage.removeItem(key)
  }
}

export function coalesceCreate(items: Entry[], clientKey: string, payload: OutboxPayload, meta?: Entry["meta"], submitted?: OutboxPayload): Entry[] {
  const existing = items.find((i) => i.client_key === clientKey)
  const body = { ...payload, client_key: clientKey }
  if (existing) {
    if (existing.status !== "pending" || JSON.stringify(existing.payload) !== JSON.stringify(body)) {
      throw Error("本机已保存同一笔记录，无法重复提交。请在流水中核对")
    }
    if (!submitted || existing.upload) return items
  }
  const entry: Entry = existing ?? {
    op_id: makeOpId(),
    rev: 1,
    action: "create",
    temp_id: nextTempId(items),
    client_key: clientKey,
    payload: body,
    meta,
    status: "pending",
    created_at: new Date().toISOString(),
  }
  // 在线请求丢失响应时，服务端可能已入账。后续修改只能在用原始幂等键核对后发送。
  let next = entry
  if (submitted) {
    const sent = { ...submitted, client_key: clientKey }
    const upload = freezeUpload({ ...entry, payload: sent })
    next = { ...entry, upload, rev: upload.rev + Number(JSON.stringify(sent) !== JSON.stringify(body)) }
  }
  return existing ? items.map((item) => item === existing ? next : item) : [...items, next]
}

export function canForceConflict(item: Entry): boolean {
  const tx = item.server_transaction
  if (item.status !== "conflict" || item.force || item.action === "create" || !tx || tx.id !== item.transaction_id) return false
  if (item.action === "delete" && (tx.refunded_cents ?? 0) > 0) return false
  if (item.replayConflict) {
    const key = item.client_key?.trim()
    return Boolean(tx.updated_at?.trim() && key && (tx.client_key ?? key) === key)
  }
  return Boolean(item.base_updated_at && tx.updated_at && item.base_updated_at !== tx.updated_at)
}

export function retryReviewedConflict(item: Entry): Entry {
  if (!canForceConflict(item)) throw Error("无法强制覆盖，请核对服务端记录")
  // 仅确认用户看过的这一版。再次变更仍须返回冲突，不能无条件覆盖。
  const reviewed = item.server_transaction!
  const { replayConflict: _replay, ...existing } = item
  return {
    ...existing, op_id: makeOpId(), force: undefined, base_updated_at: reviewed.updated_at,
    meta: { ...existing.meta, prev_tx: reviewed },
    status: "pending", message: undefined, server_transaction: undefined,
  }
}

export function coalesceUpdate(
  items: Entry[], targetId: number, payload: OutboxPayload, baseUpdatedAt?: string, meta?: Entry["meta"],
): Entry[] {
  const existing = items.find((i) => targetId < 0 ? i.temp_id === targetId : i.transaction_id === targetId)
  if (existing?.status === "conflict") throw Error("本机修改与服务端冲突，请先在同步状态中核对")
  if (targetId < 0 && !existing) throw Error("本机记录已同步或不存在，请刷新后重试")
  if (existing?.action === "delete") throw Error("该记录已标记删除，无法继续修改")
  const temp = targetId < 0
  const updated: Entry = {
    ...existing,
    op_id: existing?.status === "pending" ? existing.op_id : makeOpId(),
    rev: (existing?.rev ?? 0) + 1,
    action: temp ? "create" : "update",
    transaction_id: temp ? undefined : targetId,
    payload: temp ? { ...payload, client_key: existing?.client_key } : payload,
    base_updated_at: temp ? undefined : existing?.base_updated_at || baseUpdatedAt,
    force: false,
    meta: { ...existing?.meta, ...meta, prev_tx: temp ? undefined : existing?.meta?.prev_tx ?? meta?.prev_tx },
    status: "pending",
    message: undefined,
    server_transaction: undefined,
    created_at: existing?.created_at ?? new Date().toISOString(),
  }
  return existing ? items.map((i) => i === existing ? updated : i) : [...items, updated]
}

function sameDraft(payload: OutboxPayload | undefined, previous: Transaction): boolean {
  if (!payload) return false
  const fields = (tx: OutboxPayload) => [
    tx.type, tx.amount_cents, tx.account_id, tx.to_account_id ?? null, tx.category_id ?? null,
    tx.occurred_on, tx.remark ?? "", tx.tags ?? [], Boolean(tx.exclude_from_stats), tx.refund_of_id ?? null,
    tx.client_key ?? "", tx.external_source ?? "", tx.external_ref ?? "",
  ]
  return JSON.stringify(fields(payload)) === JSON.stringify(fields(previous))
}

function matchesFrozenCreate(operation: SyncOp, tx: Transaction): boolean {
  const { payload } = operation
  if (!payload) return false
  // 服务端规范化外部单号和来源，旧回执可能省略 client_key。
  const client_key = (payload.client_key || operation.client_key)?.trim()
  return sameDraft({
    ...payload, client_key, external_source: payload.external_source?.trim().toLowerCase(), external_ref: payload.external_ref?.trim(),
  }, { ...tx, client_key: tx.client_key ?? client_key })
}

export function coalesceDelete(items: Entry[], targetId: number, baseUpdatedAt?: string, prevTx?: Transaction): Entry[] {
  const existing = items.find((i) => targetId < 0 ? i.temp_id === targetId : i.transaction_id === targetId)
  if (existing && existing.status !== "pending") throw Error("此笔操作存在同步冲突，请先在同步状态中核对")
  if (prevTx && existing?.action !== "delete" && (existing || prevTx._pending)) {
    if (prevTx.id !== targetId || (targetId > 0 && !prevTx._pending) || !sameDraft(existing?.payload, prevTx)) {
      throw Error("本机记录已修改，删除冲突。请刷新后重新选择")
    }
  }
  if (targetId < 0) {
    if (!existing) throw Error("本机记录已同步或不存在，请刷新后重试")
    if (existing.upload) throw Error("该记录已开始上传，暂时无法取消。请同步完成后再删除")
    return items.filter((i) => i !== existing)
  }
  if (existing?.action === "delete") return items
  const original = existing?.meta?.prev_tx ?? prevTx
  const next: Entry = {
    op_id: existing?.upload ? existing.op_id : makeOpId(),
    rev: (existing?.rev ?? 0) + 1,
    upload: existing?.upload,
    action: "delete",
    transaction_id: targetId,
    base_updated_at: existing?.base_updated_at || baseUpdatedAt,
    meta: original ? { prev_tx: original } : undefined,
    status: "pending",
    created_at: new Date().toISOString(),
  }
  return [...items.filter((i) => i !== existing), next]
}

function freezeUpload(item: Entry) {
  const { op_id, action, transaction_id, client_key, base_updated_at, payload } = item
  const operation = { op_id, action, transaction_id, client_key, base_updated_at, payload }
  return { rev: item.rev ?? 0, operation }
}

export function prepareUploads(items: Entry[], batch: SyncOp[], attempted: Set<string>): Entry[] {
  return items.map((item) => {
    if (item.status !== "pending" || batch.length >= 100 || attempted.has(item.op_id)) return item
    if (item.force || item.upload?.operation.force) {
      return { ...item, status: "conflict", message: "旧版覆盖请求已暂停，请重新核对服务端记录" }
    }
    const upload = item.upload ?? freezeUpload(item)
    batch.push(upload.operation)
    attempted.add(item.op_id)
    return item.upload ? item : { ...item, upload }
  })
}

export function reconcileUploads(items: Entry[], results: Map<string, SyncOpResult>): Entry[] {
  const next: Entry[] = []
  for (const item of items) {
    const result = results.get(item.op_id)
    if (!item.upload || !result) {
      next.push(item)
      continue
    }
    const { upload, ...current } = item
    const changed = upload.rev !== (current.rev ?? 0)
    if (result.status === "applied" || result.status === "duplicate_ignored") {
      if (!changed) continue
      const tx = result.transaction
      if (upload.operation.action === "create") {
        if (!tx?.id || tx.id < 0) throw Error("无法确认新增交易，请稍后重试")
        // 去重可能返回另一台设备修改后的交易，不能拿未核对的版本作为本机编辑的基线。
        if (!tx.updated_at?.trim() || (result.status === "duplicate_ignored" && !matchesFrozenCreate(upload.operation, tx))) {
          next.push({
            ...current, action: "update", transaction_id: tx.id, temp_id: undefined, base_updated_at: undefined,
            status: "conflict", replayConflict: true, server_transaction: tx,
            message: "新增已入账，请先核对服务端记录和本机修改",
          })
          continue
        }
      }
      next.push({
        ...current,
        op_id: makeOpId(),
        action: current.action === "delete" ? "delete" : "update",
        temp_id: undefined,
        transaction_id: tx?.id ?? current.transaction_id,
        base_updated_at: tx?.updated_at ?? current.base_updated_at,
        meta: tx ? { ...current.meta, prev_tx: tx } : current.meta,
      })
    } else if (changed && result.status !== "conflict") {
      next.push({ ...current, op_id: makeOpId() })
    } else {
      next.push({
        ...current, status: result.status === "conflict" ? "conflict" : "error",
        message: result.message || "同步冲突", server_transaction: result.server_transaction,
      })
    }
  }
  return next
}
