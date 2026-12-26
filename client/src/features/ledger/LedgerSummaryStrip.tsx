import { Pencil, Trash2 } from "lucide-react"
import { MoneyText } from "@/components/bento"
import { Button } from "@/components/ui"
import { cn } from "@/lib/utils"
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
    const inc = tx.type === "income" && !tx.exclude_from_stats && tx.refund_of_id == null ? tx.amount_cents : 0
    const exp = tx.exclude_from_stats
      ? 0
      : tx.type === "expense"
        ? tx.amount_cents
        : tx.type === "income" && tx.refund_of_id != null
          ? -tx.amount_cents
          : 0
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
  disabled,
  isError,
  incomeCents,
  expenseCents,
  totalCount,
  selectedCount,
  onBatchEdit,
  onBatchDelete,
  onClearSelection,
  filterContext,
  onResetFilters,
}: {
  disabled?: boolean
  isError?: boolean
  incomeCents?: number
  expenseCents?: number
  totalCount?: number
  selectedCount: number
  onBatchEdit: () => void
  onBatchDelete: () => void
  onClearSelection: () => void
  filterContext?: string
  onResetFilters?: () => void
}) {
  const hasSummary = !isError && (typeof incomeCents === "number" || typeof expenseCents === "number" || typeof totalCount === "number")
  const netCents = typeof incomeCents === "number" && typeof expenseCents === "number" ? incomeCents - expenseCents : undefined
  const active = Boolean(hasSummary || filterContext || selectedCount > 0)
  return (
    <div
      data-slot={active ? "card" : undefined}
      className={cn(
        "overflow-hidden rounded-[var(--radius-card)]",
        active ? "mb-3 border border-[var(--edge)] bg-[var(--card)] shadow-[var(--shadow-card)]" : "mb-0 border-0",
      )}
    >
      {hasSummary && (
        <div
          className={cn(
            "grid grid-cols-2 sm:grid-cols-4 sm:divide-x sm:divide-[var(--edge)]/70",
            (filterContext || selectedCount > 0) && "border-b border-[var(--edge)]",
            disabled && "opacity-65",
          )}
        >
          <div className="flex flex-col gap-0.5 border-r border-b border-[var(--edge)]/60 px-4 py-2.5 sm:border-r-0 sm:border-b-0 sm:px-5 sm:py-3">
            <span className="text-[11.5px] leading-tight text-[var(--muted)]">支出</span>
            <MoneyText value={typeof expenseCents === "number" ? -expenseCents : undefined} className="text-[15px] leading-snug text-[var(--danger)]" />
          </div>
          <div className="flex flex-col gap-0.5 border-b border-[var(--edge)]/60 px-4 py-2.5 sm:border-b-0 sm:px-5 sm:py-3">
            <span className="text-[11.5px] leading-tight text-[var(--muted)]">收入</span>
            <MoneyText value={incomeCents} signed className="text-[15px] leading-snug text-[var(--income)]" />
          </div>
          <div className="flex flex-col gap-0.5 border-r border-[var(--edge)]/60 px-4 py-2.5 sm:border-r-0 sm:px-5 sm:py-3">
            <span className="text-[11.5px] leading-tight text-[var(--muted)]">结余</span>
            <MoneyText
              value={netCents}
              signed
              className={cn(
                "text-[15px] leading-snug",
                typeof netCents === "number" && netCents < 0 ? "text-[var(--danger)]" : "text-[var(--ink)]",
              )}
            />
          </div>
          <div className="flex flex-col gap-0.5 px-4 py-2.5 sm:px-5 sm:py-3">
            <span className="text-[11.5px] leading-tight text-[var(--muted)]">笔数</span>
            <span className="text-[15px] leading-snug font-semibold tabular-nums text-[var(--ink)]">
              {typeof totalCount === "number" ? `${totalCount} 笔` : "—"}
            </span>
          </div>
        </div>
      )}
      {filterContext && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--edge)] bg-[var(--slot)]/45 px-4 py-2 text-[12px]">
          <span className="min-w-0 flex-1 truncate font-medium text-[var(--ink-secondary)]" title={filterContext}>
            当前筛选：{filterContext}
          </span>
          {onResetFilters && (
            <button type="button" aria-label="清除当前条件" onClick={onResetFilters} className="shrink-0 cursor-pointer text-[var(--accent-ink)] hover:underline">
              清除筛选
            </button>
          )}
        </div>
      )}
      <div className="collapse-grid motion-reduce:transition-none" data-open={selectedCount > 0} inert={!selectedCount} aria-hidden={!selectedCount}>
        <div className="collapse-grid-inner">
          <div className="flex flex-wrap items-center justify-between gap-2 bg-[var(--slot)]/55 px-4 py-2">
            <span className="text-[12.5px] font-medium tabular-nums text-[var(--muted)]">已选 {selectedCount} 笔</span>
            <div className="flex min-h-8 items-center gap-1.5 [&_button]:rounded-[var(--radius-chip)]">
              {selectedCount > 0 && (
                <>
                  <Button variant="ghost" size="sm" onClick={onClearSelection}>取消</Button>
                  <Button variant="soft" size="sm" disabled={disabled} onClick={onBatchEdit}>
                    <Pencil size={13} />
                    <span>批量编辑</span>
                  </Button>
                  <Button variant="danger" size="sm" disabled={disabled} onClick={onBatchDelete}>
                    <Trash2 size={13} />
                    <span>删除所选</span>
                  </Button>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
