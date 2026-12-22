import { useCallback, useState } from "react"
import { notify } from "@/core"
import { localDateFromISO, type PendingPayment } from "@/platform/nativePayments"
import { syntheticTxFromItem } from "@/platform/syncOverlay"
import type { OutboxItem, Transaction } from "@/types/api"
import type { Quick } from "./QuickEntryModal"

interface QuickDraft {
  text?: string
  aiOpen?: boolean
  initial?: Parameters<typeof Quick>[0]["initial"]
  pendingHash?: string
}

export function pendingTransaction(item: OutboxItem): Transaction | undefined {
  if (item.status !== "pending" || item.action === "delete") return
  if (item.action === "create" ? (item.temp_id ?? 0) >= 0 : (item.transaction_id ?? 0) <= 0) return
  const tx = syntheticTxFromItem(item, item.meta?.prev_tx?.refunded_cents)
  if (!tx) return
  if (item.action === "update") tx.updated_at = item.base_updated_at || item.meta?.prev_tx?.updated_at || ""
  return tx
}

export function canEditTransaction(tx: Transaction) {
  return Number.isSafeInteger(tx.id) && tx.id !== 0 &&
    Number.isSafeInteger(tx.amount_cents) && tx.amount_cents > 0 &&
    Number.isSafeInteger(tx.account_id) && tx.account_id > 0 &&
    /^\d{4}-\d{2}-\d{2}$/.test(tx.occurred_on) && Boolean(tx.updated_at) &&
    (tx.type === "expense" || tx.type === "income" || (tx.type === "transfer" && !!tx.to_account_id)) &&
    tx.category_id !== undefined && Array.isArray(tx.tags)
}

export function useQuickDialog() {
  const [quickState, setQuickState] = useState<QuickDraft & { open: boolean; seq: number }>({ open: false, seq: 0 })
  const show = useCallback((draft: QuickDraft) => {
    // 保存回执和原生快捷方式可能在用户已打开另一份表单后触发。
    if (document.querySelector('[data-slot="dialog-content"] form')) {
      notify("无法打开记账，请先保存或关闭当前表单")
      return
    }
    setQuickState((prev) => prev.open ? prev : { ...draft, open: true, seq: prev.seq + 1 })
  }, [])

  const openQuick = useCallback((text?: string, aiOpen = false) => show({ text, aiOpen }), [show])
  const openPendingPayment = useCallback((item: PendingPayment) => show({
    pendingHash: item.hash,
    initial: { type: "expense", amount_cents: item.amount_cents, remark: item.merchant.trim(), occurred_on: localDateFromISO(item.created_at) },
  }), [show])
  const editTransaction = useCallback((tx: Transaction) => {
    if (!canEditTransaction(tx)) return notify("交易信息不完整，无法编辑，请刷新明细")
    show({ initial: tx })
  }, [show])
  const closeQuick = () => setQuickState((p) => p.seq === quickState.seq ? { open: false, seq: p.seq } : p)
  return { quickState, openQuick, openPendingPayment, editTransaction, closeQuick }
}
