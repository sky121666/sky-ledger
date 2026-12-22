import { useState } from "react"
import { useConfirm } from "@/components/ui"
import { invalidateDomainQueries, notify, useApp } from "@/core"
import { api, isOffline } from "@/platform/bridge"
import { getSyncStatus } from "@/platform/syncQueue"
import type { Transaction } from "@/types/api"
import { deleteTransactionById } from "./api"
import { pendingChange, transactionVersions } from "./batchTransactions"
import { RefundDeleteDialog, type RefundAction } from "./RefundDeleteDialog"

interface DeletePreview {
  transaction: Transaction
  refunds: Transaction[]
}

const pendingMessage = "这笔交易或关联退款有待同步变更，暂时无法删除"

function hasPendingChange(tx: Transaction) {
  return tx.id > 0 && (tx._pending || pendingChange(getSyncStatus().items, tx.id, tx.client_key))
}

export function useTransactionDelete() {
  const { user } = useApp()
  const confirm = useConfirm()
  const [dialog, setDialog] = useState<(DeletePreview & { done: () => void }) | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  const requestDelete = async (tx: Transaction, done: () => void) => {
    if (busy || dialog || !tx.id) return
    if (tx.id > 0) {
      if (!tx.updated_at?.trim()) return notify("缺少交易版本，无法删除，请刷新明细")
      if (hasPendingChange(tx)) return notify(pendingMessage)
      if (isOffline() && tx.refunded_cents) return notify("离线时无法处理关联退款，请联网后再删除原支出")
    }
    setBusy(true)
    setError("")
    try {
      if (tx.id > 0 && tx.type === "expense" && !isOffline()) {
        const preview = (await api(`transactions/${tx.id}/delete-preview`)) as DeletePreview
        if (isOffline()) throw Error("请联网后重新核对关联退款")
        if (preview.transaction.updated_at !== tx.updated_at || (!preview.refunds.length && tx.refunded_cents)) {
          throw Error("交易或关联退款已变化，请重新打开明细核对")
        }
        if (preview.refunds.length) {
          setDialog({ ...preview, done })
          return
        }
      }
      const ok = await confirm({
        title: tx.id < 0 ? "取消这笔待同步记录？" : "删除这笔交易？",
        description: "删除会回滚账户余额。若发现关联退款或报销，将停止删除。",
        confirmLabel: "删除", destructive: true,
      })
      if (!ok) return
      if (hasPendingChange(tx)) return notify(pendingMessage)
      await deleteTransactionById(user, tx.id, tx.updated_at, tx, done)
    } catch (e) {
      notify(`无法删除，${e instanceof Error ? e.message : String(e)}`)
      void invalidateDomainQueries("transactions")
    } finally {
      setBusy(false)
    }
  }

  const submit = async (action: RefundAction, target?: Transaction) => {
    if (busy || !dialog) return
    const { transaction, refunds, done } = dialog
    if (isOffline()) return setError("请联网后重新核对退款，关联删除不会离线提交。")
    if ([transaction, ...refunds, ...(target ? [target] : [])].some(hasPendingChange)) {
      return setError("有待同步变更，请完成同步后再试。")
    }
    setBusy(true)
    setError("")
    try {
      const result = await api(`transactions/${transaction.id}/delete-with-refunds`, "POST", {
        action, base_updated_at: transaction.updated_at, refund_versions: transactionVersions(refunds),
        ...(action === "relink" && target ? { target_id: target.id, target_updated_at: target.updated_at } : {}),
      }) as { deleted: number }
      setDialog(null)
      done()
      notify(`已删除 ${result.deleted} 笔交易`)
    } catch (e) {
      setError(e instanceof TypeError ? "无法确认删除结果，请联网刷新明细后核对。" : e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
      void invalidateDomainQueries("transactions")
    }
  }

  const deleteDialog = dialog && (
    <RefundDeleteDialog transaction={dialog.transaction} refunds={dialog.refunds} busy={busy} error={error}
      onClose={() => { if (!busy) setDialog(null) }} onSubmit={submit} />
  )
  return { requestDelete, deleteDialog, deleting: busy || !!dialog }
}
