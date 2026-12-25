import type { ReactNode } from "react"
import { cn } from "@/lib/utils"
import { formatCompactCents } from "./formatBlockMoney"

export interface CalendarHeatmapProps {
  year: number
  month: number
  days: Record<number, { expenseCents: number; incomeCents?: number; count?: number }>
  selectedDate?: string
  todayDate?: string
  hidden?: boolean
  onSelectDate?: (date: string) => void
  title?: ReactNode
  className?: string
}

const weekdays = ["一", "二", "三", "四", "五", "六", "日"]
const pad = (value: number) => String(value).padStart(2, "0")

export function CalendarHeatmap({
  year, month, days, selectedDate, todayDate, hidden, onSelectDate, title, className,
}: CalendarHeatmapProps) {
  const offset = (new Date(year, month - 1, 1).getDay() + 6) % 7
  const length = new Date(year, month, 0).getDate()
  const dates = Array.from({ length }, (_, index) => index + 1)
  const maxExpense = Math.max(0, ...dates.map((day) => days[day]?.expenseCents ?? 0))
  const prefix = `${String(year).padStart(4, "0")}-${pad(month)}`
  return (
    <section className={cn("min-w-0 rounded-[var(--radius-card)] border border-[var(--edge)] bg-[var(--card)] p-3.5 text-[var(--ink)] tabular-nums shadow-[var(--shadow-card)] sm:p-4", className)}>
      {title != null && <div className="mb-3 text-sm font-medium">{title}</div>}
      <div className="grid grid-cols-7 gap-0.5 text-center text-xs sm:gap-1">
        {weekdays.map((label) => <span className="py-1 text-[var(--muted)]" key={label}>{label}</span>)}
        {Array.from({ length: offset }, (_, i) => <span aria-hidden key={`blank-${i}`} />)}
        {dates.map((day) => {
          const date = `${prefix}-${pad(day)}`
          const selected = date === selectedDate
          const today = date === todayDate
          const { expenseCents: out = 0, incomeCents: inc = 0, count = 0 } = days[day] ?? {}
          const heat = !hidden && out > 0 ? 5 + 21 * out / maxExpense : 0
          return (
            <button
              key={date}
              type="button"
              data-day={day}
              aria-pressed={selected}
              aria-current={today ? "date" : undefined}
              onClick={() => onSelectDate?.(selected ? "" : date)}
              style={heat ? { backgroundColor: `color-mix(in srgb, var(--accent) ${heat}%, transparent)` } : undefined}
              className={cn(
                "flex min-h-12 sm:min-h-[54px] min-w-0 flex-col items-center justify-center rounded-[var(--radius-chip)] border border-transparent py-1 cursor-pointer transition-[border-color,background-color,scale] duration-150 ease-[var(--ease-out-strong)] motion-safe:active:scale-[0.96] hover:border-[var(--edge-strong)]",
                selected && "ring-1 ring-[var(--accent)] ring-inset",
              )}
            >
              <span className={cn("mb-0.5 font-medium", today && "font-bold text-[var(--accent-ink)] underline underline-offset-2")}>
                <span className="sr-only">{prefix}-</span>{day}
              </span>
              {hidden ? (
                (out > 0 || inc > 0 || count > 0) && <span className="text-[var(--muted)]">•</span>
              ) : (
                <>
                  {out > 0 && <span className="max-w-full truncate text-[9.5px] leading-tight tracking-[-0.03em] sm:text-xs">−{formatCompactCents(out, hidden)}</span>}
                  {inc > 0 && <span className="max-w-full truncate text-[9.5px] leading-tight tracking-[-0.03em] text-[var(--income)] sm:text-xs">+{formatCompactCents(inc, hidden)}</span>}
                </>
              )}
            </button>
          )
        })}
      </div>
    </section>
  )
}
