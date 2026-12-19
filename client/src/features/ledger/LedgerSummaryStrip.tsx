import { ArrowDownLeft, ArrowUpRight, Trash2, Wallet } from "lucide-react"
import { MoneyText, SegmentedBar } from "@/components/bento"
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
    <div className="mb-4 grid grid-cols-3 gap-3 max-md:grid-cols-1">
      <div className="flex items-center justify-between gap-3 rounded-[20px] border border-[var(--edge)] bg-[var(--card)] px-5 py-4 shadow-[var(--shadow-card)] max-md:rounded-[18px] max-md:px-4">
        <div className="min-w-0">
          <div className="text-[12px] font-medium text-[var(--muted)]">本期收入</div>
          <MoneyText value={income} signed className="mt-1 block truncate text-[20px] font-bold text-[var(--accent-ink)]" />
        </div>
        <span className="grid size-9 shrink-0 place-items-center rounded-[12px] bg-[var(--accent-soft)] text-[var(--accent-ink)]">
          <ArrowDownLeft size={17} />
        </span>
      </div>

      <div className="flex items-center justify-between gap-3 rounded-[20px] border border-[var(--edge)] bg-[var(--card)] px-5 py-4 shadow-[var(--shadow-card)] max-md:rounded-[18px] max-md:px-4">
        <div className="min-w-0">
          <div className="text-[12px] font-medium text-[var(--muted)]">本期支出</div>
          <MoneyText value={-expense} className="mt-1 block truncate text-[20px] font-bold text-[var(--ink)]" />
        </div>
        <span className="grid size-9 shrink-0 place-items-center rounded-[12px] bg-[var(--slot)] text-[var(--ink-secondary)]">
          <ArrowUpRight size={17} />
        </span>
      </div>

      <div className="flex flex-col justify-between rounded-[20px] border border-[var(--edge)] bg-[var(--card)] px-5 py-4 shadow-[var(--shadow-card)] max-md:rounded-[18px] max-md:px-4">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[12px] font-medium text-[var(--muted)]">净结余 · {totalCount ?? 0} 笔</div>
            <MoneyText value={net} signed className="mt-1 block truncate text-[20px] font-bold text-[var(--ink)]" />
          </div>
          {selectedCount > 0 ? (
            <Button variant="danger" size="sm" onClick={onBatchDelete}>
              <Trash2 size={13} />
              <span>删除所选 ({selectedCount})</span>
            </Button>
          ) : (
            <span className="grid size-9 shrink-0 place-items-center rounded-[12px] bg-[var(--slot)] text-[var(--ink-secondary)]">
              <Wallet size={16} />
            </span>
          )}
        </div>
        <SegmentedBar
          heightClass="h-1.5"
          className="mt-2.5"
          segments={[
            { key: "in", value: income, color: "var(--accent)" },
            { key: "out", value: expense, color: "var(--ink)", opacity: 0.28 },
          ]}
        />
      </div>
    </div>
  )
}
