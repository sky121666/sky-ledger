import { CalendarHeatmap } from "@/components/blocks"
import { monthISO, todayISO, useApiQuery, useApp } from "@/core"
import type { TrendPoint } from "@/types/api"

export function LedgerCalendarPanel({ open, month: rawMonth, selectedDate, onSelectDate, onQuickAddDate }: {
  open: boolean
  month: string
  selectedDate: string
  onQuickAddDate?: (date: string) => void
  onSelectDate: (date: string) => void
}) {
  const hideAmounts = useApp().prefs.hide_amounts
  const month = /^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(rawMonth) ? rawMonth : monthISO()
  const [year, monthNum] = month.split("-").map(Number)
  const { data, isLoading, isPlaceholderData, isError } = useApiQuery<{ items: TrendPoint[] }>(
    open ? `analytics/trend?period=month&value=${month}` : "",
  )
  const days: Record<number, { expenseCents: number; incomeCents?: number; count?: number }> = {}
  for (const { label, expense_cents, income_cents, tx_count } of data?.items ?? []) {
    if (!label?.startsWith(`${month}-`) || !/^\d{4}-\d{2}-\d{2}$/.test(label)) continue
    days[Number(label.slice(-2))] = { expenseCents: expense_cents, incomeCents: income_cents, count: tx_count }
  }

  return (
    <CalendarHeatmap
      year={year} month={monthNum} days={days} selectedDate={selectedDate}
      todayDate={todayISO()} hidden={hideAmounts} onSelectDate={onSelectDate}
      title={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <span className="shrink-0">{year}年{monthNum}月 收支日历</span>
            {(isError || isLoading || isPlaceholderData) && (
              <span role="status" className="text-xs text-[var(--muted)]">{isError ? "日汇总暂不可用" : "加载中…"}</span>
            )}
            {selectedDate && (
              <span className="rounded-[var(--radius-chip)] bg-[var(--accent-soft)] px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-[var(--accent-ink)]">
                已筛 <span className="sm:hidden">{selectedDate.slice(5)}</span><span className="hidden sm:inline">{selectedDate}</span>
              </span>
            )}
          </div>
          {selectedDate && (
            <div className="ml-auto flex flex-wrap items-center gap-x-3 text-xs font-medium text-[var(--accent-ink)]">
              {onQuickAddDate && (
                <button type="button" className="min-h-8 cursor-pointer hover:underline"
                  onClick={() => onQuickAddDate(selectedDate)}>补记这一天</button>
              )}
              <button type="button" className="min-h-8 cursor-pointer hover:underline"
                onClick={() => onSelectDate("")}>显示整月</button>
            </div>
          )}
        </div>
      }
    />
  )
}
