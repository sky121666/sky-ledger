import { invalidateDomainQueries, makeIdempotencyKey, notify } from "@/core"
import { api, isOffline } from "@/platform/bridge"
import { deleteTransactionOfflineAware, saveTransactionOfflineAware } from "@/platform/syncQueue"
import type { OutboxItem, QuickMode, SaveTransactionPayload } from "./syncTypes"
import type { Transaction } from "@/types/api"

export interface SavedEntry {
  local: boolean
  transaction?: Transaction
  editId?: number
  clientKey: string
  amountCents: number
  account: string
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
  onError?: (message: string) => void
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
        account: (transaction?.type ?? body.type) === "transfer" && to ? `${from} → ${to}` : from,
      }
    } else {
      await (editId ? api(`transactions/${editId}`, "PUT", body) : api(mode, "POST", body))
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    if (args.onError) args.onError(message)
    else notify(message)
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
