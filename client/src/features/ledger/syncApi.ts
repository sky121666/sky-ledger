import { invalidateDomainQueries, makeIdempotencyKey, notify } from "@/core"
import { api, isOffline } from "@/platform/bridge"
import { deleteTransactionOfflineAware, saveTransactionOfflineAware } from "@/platform/syncQueue"
import type { OutboxItem, QuickMode, SaveTransactionPayload } from "./syncTypes"
import type { Transaction } from "@/types/api"

export async function submitLedgerEntryOfflineAware(args: {
  mode: QuickMode
  editId?: number
  baseUpdatedAt?: string
  existing?: Transaction
  meta?: OutboxItem["meta"]
  user: number
  idempotencyKey?: string
  body: SaveTransactionPayload
  done: () => void
}): Promise<boolean> {
  const { mode, editId, baseUpdatedAt, existing, meta, user, idempotencyKey, body, done } = args
  try {
    let result: unknown
    if (mode === "transactions") {
      result = await saveTransactionOfflineAware({
        user,
        editId,
        baseUpdatedAt,
        clientKey: idempotencyKey || makeIdempotencyKey(),
        body,
        meta: { ...meta, prev_tx: existing },
      })
    } else {
      result = editId ? await api(`transactions/${editId}`, "PUT", body) : await api(mode, "POST", body)
    }
    done()
    notify(typeof result === "string" ? result : "已保存")
    if (!isOffline() && !(editId && editId < 0)) {
      await invalidateDomainQueries(mode)
    }
    return true
  } catch (e) {
    notify(e instanceof Error ? e.message : String(e))
    return false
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
