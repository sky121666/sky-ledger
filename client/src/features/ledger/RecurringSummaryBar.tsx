import { MoneyText } from "@/components/bento"
import { todayISO } from "@/core"
import type { RecurringItem } from "@/types/api"
import { useLibraryItems } from "./api"

const PERIODS_PER_YEAR: Record<string, number> = {
  daily: 365,
  weekly: 52,
  monthly: 12,
  quarterly: 4,
  yearly: 1,
}

export function summarizeRecurring(items: RecurringItem[], today = todayISO()) {
  const monthPrefix = today.slice(0, 7)
  let activeCount = 0
  let annualExpenseCents = 0
  let upcomingThisMonth = 0
  for (const item of items) {
    const next = item.next_run_on?.trim() || ""
    const active = item.auto_enabled !== false && Boolean(next)
    if (!active) continue
    activeCount += 1
    if (item.type === "expense" && item.amount_cents > 0) {
      const factor = PERIODS_PER_YEAR[item.frequency || "monthly"] ?? 12
      annualExpenseCents += item.amount_cents * factor
    }
    if (next.startsWith(monthPrefix) && next >= today) {
      upcomingThisMonth += 1
    }
  }
  const monthlyExpenseCents = Number.isSafeInteger(annualExpenseCents)
    ? Math.round(annualExpenseCents / 12)
    : 0
  return { activeCount, monthlyExpenseCents, upcomingThisMonth }
}

export function RecurringSummaryBar() {
  const list = useLibraryItems("recurring") as RecurringItem[]
  if (list.length === 0) return null
  const { activeCount, monthlyExpenseCents, upcomingThisMonth } = summarizeRecurring(list)
  return (
    <div
      role="region"
      aria-label="周期支出概览"
      className="mb-3 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-[var(--radius-slot)] bg-[var(--slot)] px-3.5 py-2 text-xs text-[var(--ink-secondary)]"
    >
      <span>
        启用规则 <strong className="font-semibold tabular-nums text-[var(--ink)]">{activeCount}</strong> 项
      </span>
      <span aria-hidden className="text-[var(--muted)]">·</span>
      <span>
        预计月固定支出{" "}
        <MoneyText value={monthlyExpenseCents} className="font-semibold text-[var(--ink)]" />
      </span>
      <span aria-hidden className="text-[var(--muted)]">·</span>
      <span>
        本月待执行 <strong className="font-semibold tabular-nums text-[var(--ink)]">{upcomingThisMonth}</strong> 笔
      </span>
    </div>
  )
}
