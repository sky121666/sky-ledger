import { useEffect, useState } from "react"
import { todayISO, useApp } from "@/core"
import { BentoCard } from "@/components/bento"
import type { TrendPoint } from "@/types/api"
import type { AnalyticsPeriod } from "./api"
import { formatCompactCents } from "@/components/blocks"
import { cn, formatMoney } from "@/lib/utils"
import { CalendarDayPanel } from "./CalendarDayPanel"
import { calendarGrid } from "./calendarUtils"

const weekdays = ["一", "二", "三", "四", "五", "六", "日"]

const circumference = 2 * Math.PI * 8.5

function ActivityRing({ income, expense, peak }: { income: number; expense: number; peak: number }) {
  const ratio = Math.min(1, Math.max(0.08, Math.sqrt(Math.max(0, expense) / peak)))
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="8.5" fill="none" stroke="var(--slot-hover)" strokeWidth="2.5" />
      {expense > 0 && (
        <circle cx="12" cy="12" r="8.5" fill="none" strokeWidth="2.5" strokeLinecap="round"
          stroke={ratio > 0.72 ? "var(--chart-expense)" : "var(--accent)"}
          strokeDasharray={circumference} strokeDashoffset={circumference * (1 - ratio)} transform="rotate(-90 12 12)" />
      )}
      {income > 0 && <circle cx="12" cy="12" r="2.6" fill="var(--income)" />}
    </svg>
  )
}

export function CalendarFlowCard({ period, monthValue, rows, loading, refreshing, failed }: {
  period: AnalyticsPeriod
  monthValue: string
  rows: TrendPoint[]
  loading?: boolean
  refreshing?: boolean
  failed?: boolean
}) {
  const [selected, setSelected] = useState("")
  const hidden = useApp().prefs.hide_amounts
  const [last, setLast] = useState({ period, monthValue })
  useEffect(() => {
    if (!loading && !refreshing && !failed) setLast({ period, monthValue })
  }, [period, monthValue, loading, refreshing, failed])
  const shown = refreshing ? last : { period, monthValue }
  const yearly = shown.period === "year"
  const today = todayISO()
  if (loading || failed) {
    return (
      <BentoCard span={12} title="收支日历">
        <p className="py-12 text-center text-sm text-[var(--muted)]">
          {failed ? "收支日历加载失败" : "加载中…"}
        </p>
      </BentoCard>
    )
  }
  const { cells, offset, peak } = calendarGrid(shown.period, shown.monthValue, rows)
  const active = cells.find((cell) => cell.label === selected)
  const amount = (value: number) => hidden ? "••••" : formatMoney(value)

  return (
    <BentoCard span={12} title="收支日历" className="min-w-0">
      <div aria-busy={refreshing} inert={refreshing}
        className={`grid items-stretch gap-4 lg:grid-cols-12 motion-safe:transition-opacity ${refreshing ? "opacity-60" : ""}`}>
        <div className={`lg:col-span-7 ${yearly ? "grid grid-cols-3 gap-2 sm:grid-cols-4" : "grid grid-cols-7 gap-1 sm:gap-1.5"}`}>
          {!yearly && weekdays.map((day) => (
            <span key={day} className="pb-1 text-center text-xs text-[var(--muted)]">周{day}</span>
          ))}
          {Array.from({ length: offset }, (_, i) => <span key={i} aria-hidden />)}
          {cells.map(({ label, income, expense, balance, count }, i) => {
            const current = label === (yearly ? today.slice(0, 7) : today)
            return (
              <button key={label} type="button" aria-pressed={selected === label}
                aria-current={current ? "date" : undefined}
                aria-label={`${label} 收入 ${amount(income)} 支出 ${amount(expense)} 结余 ${amount(balance)} ${count ?? "—"} 笔`}
                onClick={() => setSelected(label)}
                style={yearly && !hidden && expense > 0 && peak > 0 ? {
                  backgroundColor: `color-mix(in srgb, var(--accent) ${6 + Math.round(18 * Math.min(1, expense / peak))}%, transparent)`,
                } : undefined}
                className={cn(
                  "flex flex-col items-center justify-center gap-1 rounded-[var(--radius-slot)] py-2 text-[12.5px] font-medium tabular-nums",
                  "transition-colors [@media(hover:hover)]:hover:bg-[var(--slot)] motion-safe:active:scale-[0.97]",
                  "aria-[current=date]:ring-1 aria-[current=date]:ring-[var(--accent)] aria-pressed:bg-[var(--slot-hover)] aria-pressed:ring-1 aria-pressed:ring-[var(--ink)]",
                  yearly && "border border-[var(--edge)]/70 py-2.5",
                )}>
                <ActivityRing income={hidden ? 0 : income} expense={hidden ? 0 : expense} peak={peak} />
                {i + 1}{yearly && "月"}
                {yearly && !hidden && (
                  <span className={cn("max-w-full truncate text-[11px] font-normal",
                    expense === 0 && income > 0 ? "text-[var(--income)]" : "text-[var(--muted)]")}>
                    {expense > 0 ? `−${formatCompactCents(expense)}` : income > 0 ? `+${formatCompactCents(income)}` : "—"}
                  </span>
                )}
              </button>
            )
          })}
        </div>
        <div className="grid min-w-0 lg:col-span-5">
          <CalendarDayPanel active={active} yearly={yearly} cells={cells} />
        </div>
      </div>
    </BentoCard>
  )
}
