import { useState } from "react"
import { MoneyText } from "@/components/bento"
import { Button, useConfirm } from "@/components/ui"
import { evalMoneyCents } from "@/core"
import { canEditTransaction } from "@/features/transactions"
import { api } from "@/platform/bridge"
import type { Transaction } from "@/types/api"
import { refreshTransactionViews } from "./syncApi"
import type { useQuickDraft } from "./useQuickDraft"

interface Props {
  editing?: Transaction
  latest?: Transaction
  draft: ReturnType<typeof useQuickDraft>
  onChanged: (current: Transaction) => void
}

function refundIssue(source: Transaction, amountRaw: string) {
  if (source.type !== "expense" || source.refund_of_id) return "原交易已变化，无法继续退款"
  const remaining = source.amount_cents - (source.refunded_cents ?? 0)
  if (remaining <= 0) return "原支出已全部退款或报销"
  try {
    if (evalMoneyCents(amountRaw) > remaining) return "退款金额超过剩余额度，请调整金额"
  } catch {
    // 表达式尚未输完，沿用记账表单的金额校验。
  }
}

export function useQuickReview({ editing, latest, draft, onChanged }: Props) {
  const confirm = useConfirm()
  const original = draft.initial.refund_source
  const subject = original ?? editing
  const [checked, setChecked] = useState<{ row: Transaction; listed?: Transaction }>()
  const [checking, setChecking] = useState(false)
  const [failure, setFailure] = useState("")
  // 按 ID 核对的结果也适用于首页、回执以及已经移出筛选范围的交易。
  const listed = latest && latest.id === subject?.id ? latest : undefined
  const current = checked && (!listed || listed === checked.listed) ? checked.row : listed ?? subject
  const stale = editing && current && editing.updated_at !== current.updated_at
  const issue = original && current ? refundIssue(current, draft.amountRaw) : undefined
  const blocked = !!(checking || failure || stale || issue)

  async function check(replace = false) {
    if (!subject || checking) return
    setChecking(true)
    setFailure("")
    try {
      // 只读预览包含完整交易和跨月已退总额，不会回退到离线列表快照。
      const { transaction } = await api(`transactions/${subject.id}/delete-preview`) as { transaction: Transaction }
      if (transaction?.id !== subject.id || !canEditTransaction(transaction)) throw Error("交易信息不完整")
      setChecked({ row: transaction, listed })
      if (editing && editing.updated_at !== transaction.updated_at) onChanged(transaction)
      if (replace) draft.loadTransaction(transaction)
    } catch (error) {
      setFailure(`刷新失败，${error instanceof Error ? error.message : "请联网重试"}`)
    } finally {
      setChecking(false)
    }
  }

  function onError(message: string, recheck: boolean) {
    draft.setFormError(message)
    if (recheck) void check()
  }

  const discard = (description: string) => confirm({
    title: "放弃未保存的修改？", description, confirmLabel: "放弃修改", destructive: true,
  })

  async function requestClose(close: () => void) {
    if (!blocked || await discard("关闭后将丢弃当前草稿。")) close()
  }

  async function refresh() {
    if (!subject) return
    if (editing && !(await discard("将用最新交易替换当前草稿。"))) return
    refreshTransactionViews(subject.id)
    await check(!!editing)
  }

  const message = checking ? "正在核对最新交易…" : failure || (stale ? "交易已变化，草稿尚未保存" : issue)
  const alert = message ? (
    <div role="alert" className="flex flex-wrap items-center gap-2 rounded-xl bg-[var(--danger-soft)] px-3 py-2 text-[12.5px] text-[var(--danger)]">
      <div className="max-h-20 min-w-0 flex-1 overflow-y-auto wrap-anywhere">
        {draft.formError && <div>{draft.formError}</div>}
        <div>{message}</div>
        {stale && current && !checking && !failure && (
          <div className="text-[var(--ink)]">最新记录 · <MoneyText value={current.amount_cents} /> · {[current.category_name, current.remark, current.account_name].filter(Boolean).join(" · ")}</div>
        )}
      </div>
      {!checking && <Button variant="soft" size="sm" onClick={() => void refresh()}>{editing ? "刷新交易" : "刷新额度"}</Button>}
    </div>
  ) : null

  return {
    alert, blocked, checking, onError, requestClose,
    refundSource: original && !checking && !failure && current?.type === "expense" ? current : undefined,
    expense: editing && !blocked ? current : undefined,
  }
}
