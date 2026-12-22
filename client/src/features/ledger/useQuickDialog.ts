import { useCallback, useState } from "react"
import { notify } from "@/core"
import { canEditTransaction } from "@/features/transactions"
import { localDateFromISO, type PendingPayment } from "@/platform/nativePayments"
import type { Transaction } from "@/types/api"
import type { Quick } from "./QuickEntryModal"

interface QuickDraft {
  text?: string
  aiOpen?: boolean
  initial?: Parameters<typeof Quick>[0]["initial"]
  pendingHash?: string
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
