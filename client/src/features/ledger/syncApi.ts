import { client, invalidateDomainQueries, makeIdempotencyKey, notify } from "@/core"
import type { FlywheelBannerCandidate } from "@/features/rules"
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
  flywheelSuggestion?: FlywheelBannerCandidate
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

async function undoDeletedTransaction(id: number) {
  try {
    const res = await api(`transactions/${id}/history?page=1&page_size=5`) as {
      items?: Array<{
        id: number
        action: string
        can_restore: boolean
        preview_token?: string
        before?: { updated_at?: string } | null
      }>
    }
    const ev = res.items?.find((row) => row.action === "delete" && row.can_restore && row.before?.updated_at && row.preview_token)
    if (!ev || !ev.before?.updated_at || !ev.preview_token) return notify("无法撤销这笔交易，请在回收站查看")
    await api(`transactions/${id}/restore`, "POST", {
      version_id: ev.id,
      preview_token: ev.preview_token,
      base_updated_at: ev.before.updated_at,
      confirm: "restore",
    })
    await invalidateDomainQueries("transactions")
    notify("已恢复这笔交易")
  } catch (e) {
    notify(e instanceof Error ? `撤销失败，${e.message}` : "撤销失败，请在回收站恢复")
  }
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
    if (!isOffline() && id > 0 && msg === "已删除") {
      notify(msg, { duration: 5000, action: { label: "撤销", onClick: () => void undoDeletedTransaction(id) } })
    } else {
      notify(msg)
    }
    if (!isOffline() && id > 0) {
      await invalidateDomainQueries("transactions")
    }
    return true
  } catch (e) {
    notify(e instanceof Error ? e.message : String(e))
    return false
  }
}
