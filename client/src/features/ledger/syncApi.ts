import { client, invalidateDomainQueries, makeIdempotencyKey, notify } from "@/core"
import { api, isOffline } from "@/platform/bridge"
import { deleteTransactionOfflineAware, saveTransactionOfflineAware } from "@/platform/syncQueue"
import type { OutboxItem, QuickMode, SaveTransactionPayload } from "./syncTypes"
import type { Transaction, TransactionsResponse } from "@/types/api"

export interface SavedEntry {
  local: boolean
  transaction?: Transaction
  editId?: number
  clientKey: string
  amountCents: number
  account: string
  ruleCandidate?: { pattern: string; type: "expense" | "income"; categoryId: number; categoryName: string }
}

export function refreshTransactionViews(id: number) {
  // 首页详情在打开编辑器时已经卸载。只标记过期会让下次打开时仍能点击旧版「编辑这笔」。
  client.removeQueries({ type: "inactive", predicate: ({ queryKey, state }) =>
    typeof queryKey[0] === "string" && queryKey[0].startsWith("transactions?") &&
    !!(state.data as TransactionsResponse | undefined)?.items?.some((row) => row.id === id && !row._pending),
  })
  void invalidateDomainQueries("transactions").catch(() => notify("刷新明细失败"))
}

export function receiptAccount(type: Transaction["type"], from: string, to?: string) {
  return type === "transfer" && to ? `${from} → ${to}` : from
}

export async function submitLedgerEntryOfflineAware(args: {
  mode: QuickMode
  editId?: number
  baseUpdatedAt?: string
  existing?: Transaction
  meta?: OutboxItem["meta"]
  user: number
  idempotencyKey?: string
  body: SaveTransactionPayload
  done: (saved?: SavedEntry) => void
  onError?: (message: string, recheck: boolean) => void
}): Promise<boolean> {
  const { mode, editId, baseUpdatedAt, existing, meta, user, idempotencyKey, body, done } = args
  const clientKey = idempotencyKey || makeIdempotencyKey()
  let saved: SavedEntry | undefined
  try {
    if (mode === "transactions") {
      const result = await saveTransactionOfflineAware({
        user,
        editId,
        baseUpdatedAt,
        clientKey,
        body,
        meta: { ...meta, prev_tx: existing },
      })
      // 请求过程中也可能断网，以实际写入结果判断是否已同步。
      const local = typeof result === "string"
      const transaction = local ? undefined : result as Transaction
      const from = transaction?.account_name || meta?.account_name || `账户 ${body.account_id}`
      const to = transaction?.to_account_name || meta?.to_account_name
      saved = {
        local, transaction, editId, clientKey: existing?.client_key || clientKey,
        amountCents: transaction?.amount_cents ?? body.amount_cents,
        account: receiptAccount(transaction?.type ?? body.type, from, to),
      }
    } else {
      await (editId ? api(`transactions/${editId}`, "PUT", body) : api(mode, "POST", body))
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    // 编辑过期与超额退款分别返回 409 和 400。传输层只传递文案，按操作类型重新核对。
    const target = editId ?? body.refund_of_id ?? 0
    const recheck = mode === "transactions" && !isOffline() && target > 0
    if (args.onError) args.onError(message, recheck)
    else notify(message)
    if (recheck) refreshTransactionViews(target)
    return false
  }
  done(saved)
  if (!saved) notify("已保存")
  if (!saved?.local && !isOffline()) {
    void invalidateDomainQueries(mode).catch(() => notify("已保存，刷新数据失败"))
  }
  return true
}

export async function deleteLedgerEntryOfflineAware(
  user: number,
  id: number,
  baseUpdatedAt?: string,
  prevTx?: Transaction,
  done?: () => void,
): Promise<boolean> {
  try {
    const msg = await deleteTransactionOfflineAware(user, id, baseUpdatedAt, prevTx)
    done?.()
    notify(msg)
    if (!isOffline() && id > 0) {
      await invalidateDomainQueries("transactions")
    }
    return true
  } catch (e) {
    notify(e instanceof Error ? e.message : String(e))
    return false
  }
}
