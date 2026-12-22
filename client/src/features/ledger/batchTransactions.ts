import { invalidateDomainQueries, notify } from "@/core"
import { api, isOffline } from "@/platform/bridge"
import { enqueueOutboxDelete, getSyncStatus } from "@/platform/syncQueue"
import { createClientKey } from "@/platform/syncTotals"
import type { OutboxItem, Transaction } from "@/types/api"
import type { BatchUpdateTransactionsPayload } from "./syncTypes"

export interface BatchConflict {
  id: number
  message: string
  server_transaction?: Transaction
}

export interface BatchResult {
  summary: string
  conflicts: BatchConflict[]
}

export function pendingChange(items: OutboxItem[], id: number, clientKey?: string) {
  // 回执丢失时已可读到正式 ID，待传新增仍只有本机 ID。此时删除会让补传重新入账。
  const key = clientKey?.trim()
  return items.some((item) => item.transaction_id === id || item.payload?.refund_of_id === id ||
    item.meta?.prev_tx?.refund_of_id === id || (key && item.action === "create" && createClientKey(item) === key))
}

export function transactionVersions(items: Transaction[]) {
  return Object.fromEntries(items.map((t) => [t.id, t.updated_at ?? ""]))
}

export async function batchUpdateTransactions(payload: BatchUpdateTransactionsPayload): Promise<BatchResult | null> {
  try {
    const res = (await api("transactions/batch-update", "POST", payload)) as { updated: number; conflicts: BatchConflict[] }
    await invalidateDomainQueries("transactions").catch(() => notify("刷新明细失败，请重新加载"))
    return { summary: `已更新 ${res.updated} 笔`, conflicts: res.conflicts }
  } catch (e) {
    notify(e instanceof TypeError ? "无法确认批量修改结果，请联网刷新后核对" : e instanceof Error ? e.message : String(e))
    return null
  }
}

export async function batchDeleteTransactions(items: Transaction[], user: number, outbox = getSyncStatus().items): Promise<BatchResult | null> {
  const conflicts: BatchConflict[] = []
  const server: Transaction[] = []
  const local: Transaction[] = []
  const selected = new Set(items.map((t) => t.id))
  for (const t of items) {
    if (t.id > 0 && (t._pending || pendingChange(outbox, t.id, t.client_key))) {
      conflicts.push({ id: t.id, message: "交易或关联退款有待同步变更，请同步后重新选择" })
    } else if ((t.refunded_cents ?? 0) > 0 || (t.refund_of_id && selected.has(t.refund_of_id))) {
      conflicts.push({ id: t.id, message: "请联网单独打开原支出，确认退款或报销的处理方式" })
    } else if (t.id < 0) {
      local.push(t)
    } else {
      server.push(t)
    }
  }

  let deleted = 0
  let queued = 0
  let cancelled = 0
  if (server.length && !isOffline()) {
    try {
      const res = (await api("transactions/batch-delete", "POST", {
        ids: server.map((t) => t.id), base_versions: transactionVersions(server),
      })) as { deleted: number; conflicts: BatchConflict[] }
      deleted = res.deleted
      conflicts.push(...res.conflicts)
      await invalidateDomainQueries("transactions").catch(() => notify("刷新明细失败，请重新加载"))
    } catch (e) {
      // The response may have been lost after commit. Never replay a batch
      // automatically as individual requests with different semantics.
      notify(e instanceof TypeError ? "无法确认删除结果，请联网刷新后核对" : e instanceof Error ? e.message : String(e))
      return null
    }
  } else {
    local.push(...server)
  }
  for (const t of local) {
    if (t.id > 0 && !t.updated_at?.trim()) {
      conflicts.push({ id: t.id, message: "缺少交易版本，请联网刷新后重新选择" })
      continue
    }
    try {
      await enqueueOutboxDelete(user, t.id, t.updated_at, t)
      if (t.id < 0) cancelled++
      else queued++
    } catch (e) {
      conflicts.push({ id: t.id, message: e instanceof Error ? e.message : "无法保存本机操作，请重试" })
    }
  }
  const summary = [
    deleted && `已删除 ${deleted} 笔`,
    queued && `${queued} 笔删除已存本机，待同步`,
    cancelled && `已取消 ${cancelled} 笔本机记录`,
  ].filter(Boolean).join("，") || "未删除任何交易"
  return { summary, conflicts }
}
