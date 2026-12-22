import { useRef, useState } from "react"
import { MoneyText } from "@/components/bento"
import { Button, ResponsiveModal, useConfirm } from "@/components/ui"
import { notify, txTypeLabels, useApp } from "@/core"
import { useSyncStatus } from "@/platform/syncQueue"
import type { Transaction } from "@/types/api"
import { batchDeleteTransactions, type BatchResult } from "./batchTransactions"

function VersionSummary({ item }: { item: Transaction }) {
  const details = [
    item.occurred_on, item.remark, item.account_name, item.to_account_name,
    item.category_name, ...(item.tags ?? []).map((t) => `#${t}`),
    item.exclude_from_stats && "不计统计", item.refund_of_id && `冲减 #${item.refund_of_id}`,
  ].filter(Boolean).join(" · ")
  return <>
    {item.refund_of_id ? "退款" : txTypeLabels[item.type]} <MoneyText value={item.amount_cents} /> · {details}
    {!!item.refunded_cents && <> · 已退 <MoneyText value={item.refunded_cents} /></>}
  </>
}

export function useLedgerBatch(edit: (t: Transaction) => void) {
  const { user } = useApp()
  const { items: outbox } = useSyncStatus()
  const confirm = useConfirm()
  const deleting = useRef(false)
  // Store the exact values the user saw. Background refetches can change or
  // remove a row while the selection or confirmation dialog is open.
  const [selectedItems, setSelectedItems] = useState<Transaction[]>([])
  const [report, setReport] = useState<(BatchResult & { before: Transaction[] }) | null>(null)
  const clearSelection = () => setSelectedItems([])
  const toggle = (item: Transaction) => setSelectedItems((prev) => prev.some((t) => t.id === item.id)
    ? prev.filter((t) => t.id !== item.id) : [...prev, item])
  const finish = (result: BatchResult) => {
    setSelectedItems((items) => items.filter((t) => !selectedItems.includes(t)))
    if (result.conflicts.length) setReport({ ...result, before: selectedItems })
    else notify(result.summary)
  }
  const remove = async () => {
    if (!selectedItems.length || deleting.current) return
    deleting.current = true
    try {
      const ok = await confirm({
        title: `删除选中的 ${selectedItems.length} 笔交易？`,
        description: "删除会回滚账户余额。已变化的记录将跳过，有关联退款或报销的支出需单独确认。",
        confirmLabel: "删除", destructive: true,
      })
      if (!ok) return
      const result = await batchDeleteTransactions(selectedItems, user, outbox)
      if (result) finish(result)
    } finally {
      deleting.current = false
    }
  }

  const dialog = report && (
    <ResponsiveModal title={`${report.conflicts.length} 笔未处理`} onClose={() => setReport(null)}
      footer={<Button variant="primary" className="w-full" onClick={() => setReport(null)}>返回明细重新选择</Button>}>
      <div className="grid gap-3 text-[13px]">
        <p className="m-0" role="status">{report.summary}。本次操作已跳过以下交易，请核对后再操作。</p>
        {report.conflicts.map(({ id, message, server_transaction: latest }) => {
          const before = report.before.find((t) => t.id === id)
          const review = latest ?? (before?.refunded_cents ? before : undefined)
          return (
            <div key={id} className="grid gap-1.5 rounded-xl bg-[var(--slot)] p-3 break-words">
              <strong>{id < 0 ? "本机记录" : `#${id}`} · {message}</strong>
              {before && <div className="text-[var(--muted)]">勾选时　<VersionSummary item={before} /></div>}
              {latest && <div>当前　<VersionSummary item={latest} /></div>}
              {review && (
                <Button size="sm" variant="soft" className="justify-self-start" onClick={() => { setReport(null); edit(review) }}>
                  打开这笔交易
                </Button>
              )}
            </div>
          )
        })}
      </div>
    </ResponsiveModal>
  )

  return { selectedItems, toggle, clearSelection, finish, remove, dialog }
}
