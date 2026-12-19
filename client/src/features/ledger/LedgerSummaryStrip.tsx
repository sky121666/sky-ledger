import { Trash2 } from "lucide-react"
import { MoneyText } from "@/components/bento"
import { Button } from "@/components/ui"
import type { Transaction } from "@/types/api"

const WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"]

export interface TransactionDayGroup {
  date: string
  label: string
  incomeCents: number
  expenseCents: number
  items: Transaction[]
}

function formatDayLabel(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  if (!match) return iso
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const weekday = WEEKDAYS[new Date(year, month - 1, day).getDay()]
  const currentYear = new Date().getFullYear()
  const prefix = year !== currentYear ? `${year}年` : ""
  return `${prefix}${month}月${day}日 ${weekday}`
}

export function groupTransactionsByDate(items: Transaction[]): TransactionDayGroup[] {
  const groups: TransactionDayGroup[] = []
  for (const tx of items) {
    const last = groups[groups.length - 1]
    const inc = tx.type === "income" ? tx.amount_cents : 0
    const exp = tx.type === "expense" ? tx.amount_cents : 0
    if (last && last.date === tx.occurred_on) {
      last.items.push(tx)
      last.incomeCents += inc
      last.expenseCents += exp
    } else {
      groups.push({
        date: tx.occurred_on,
        label: formatDayLabel(tx.occurred_on),
        incomeCents: inc,
        expenseCents: exp,
        items: [tx],
      })
    }
  }
  return groups
}

export function LedgerSummaryStrip({
  incomeCents,
  expenseCents,
  totalCount,
  selectedCount,
  onBatchDelete,
}: {
  incomeCents?: number
  expenseCents?: number
  totalCount?: number
  selectedCount: number
  onBatchDelete: () => void
}) {
  const income = incomeCents ?? 0
  const expense = expenseCents ?? 0
  const net = income - expense

  return (
    <div className="mb-3.5 flex flex-wrap items-center justify-between gap-x-6 gap-y-2 rounded-[18px] border border-[var(--edge)] bg-[var(--card)] px-5 py-3 shadow-[var(--shadow-card)] max-md:px-4">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-1.5 text-[13.5px]">
        <span className="inline-flex items-baseline gap-1.5">
          <span className="text-[12px] font-medium text-[var(--muted)]">收入</span>
          <MoneyText value={income} signed className="font-semibold text-[var(--accent-ink)]" />
        </span>
        <span className="inline-flex items-baseline gap-1.5">
          <span className="text-[12px] font-medium text-[var(--muted)]">支出</span>
          <MoneyText value={-expense} className="font-semibold text-[var(--ink)]" />
        </span>
        <span className="inline-flex items-baseline gap-1.5">
          <span className="text-[12px] font-medium text-[var(--muted)]">结余</span>
          <MoneyText value={net} signed className="font-semibold text-[var(--ink)]" />
        </span>
      </div>

      {selectedCount > 0 ? (
        <div className="flex items-center gap-2.5">
          <span className="text-[12.5px] font-medium tabular-nums text-[var(--muted)]">已选 {selectedCount} 笔</span>
          <Button variant="danger" size="sm" onClick={onBatchDelete}>
            <Trash2 size={13} />
            <span>删除所选</span>
          </Button>
        </div>
      ) : (
        <span className="text-[12.5px] font-medium tabular-nums text-[var(--muted)]">共 {totalCount ?? 0} 笔</span>
      )}
    </div>
  )
}
