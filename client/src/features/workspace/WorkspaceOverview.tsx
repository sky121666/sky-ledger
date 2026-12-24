import { Link } from "react-router-dom"
import { ArrowUpRight } from "lucide-react"
import { MoneyText } from "@/components/bento"
import { todayISO, useApp } from "@/core"
import type { TrendPoint, WidgetsBundle } from "@/types/api"

function WeeklyPulse({ rows }: { rows: TrendPoint[] }) {
  if (!rows.length) return null
  const expensePeak = Math.max(1, ...rows.map(row => Math.abs(row.expense_cents)))
  return (
    <div role="img" aria-label="近 7 日收支，圆点为收入，柱高为支出" className="flex h-10 shrink-0 items-center gap-1">
      {rows.map((row, i) => {
        const expense = Math.abs(row.expense_cents)
        const hasIncome = Math.abs(row.income_cents) > 0
        const height = expense ? Math.max(4, Math.round(expense / expensePeak * 28)) : 2
        return (
          <div key={row.date ?? i} className="grid w-2 grid-rows-[6px_28px] gap-0.5"
            title={hasIncome ? [row.date, "有收入"].filter(Boolean).join(" · ") : row.date}>
            {hasIncome && <span data-pulse-income="true" className="size-1.5 justify-self-center rounded-full bg-[var(--income)]" />}
            <span data-pulse-expense="true" style={{ height }}
              className={`row-start-2 self-end rounded-[var(--radius-chip)] ${expense ? "bg-[var(--ink)]/35" : "bg-[var(--slot-hover)]"}`} />
          </div>
        )
      })}
    </div>
  )
}

const cell = "min-w-0 bg-[var(--slot)] px-4 py-2.5 text-xs text-[var(--muted)] max-md:px-3"
const metric = "mt-1 block text-[17px] font-semibold tabular-nums wrap-anywhere"

export function WorkspaceOverview({ data, current }: { data: WidgetsBundle; current: boolean }) {
  const hidden = useApp().prefs.hide_amounts
  const previous = data.prev_month_expense_cents
  const change = !hidden && typeof previous === "number" && previous > 0
    ? (data.month_expense_cents - previous) / previous * 100 : null
  return (
    <section aria-label={current ? "今日概览" : "月度概览"}
      className="mb-3 overflow-hidden rounded-[var(--radius-card)] border border-[var(--edge)] bg-[var(--card)] shadow-[var(--shadow-card)]">
      <div className="flex flex-wrap items-end justify-between gap-3 px-4 py-3">
        <div className="min-w-0 max-w-full text-[12px] font-medium text-[var(--muted)]">
          {current ? "本月结余" : "月结余"}
          <MoneyText big value={data.month_balance_cents} className="mt-1 text-[clamp(30px,3.6vw,42px)] wrap-anywhere text-[var(--ink)]" />
        </div>
        <div className="flex items-end gap-4">
          {typeof data.active_days === "number" && data.active_days > 0 && (
            <div className="text-right text-xs leading-5 text-[var(--muted)] tabular-nums">
              已记 {data.active_days} 天
              {current && (data.streak_days ?? 0) > 1 && <div>连续 {data.streak_days} 天</div>}
            </div>
          )}
          <div className="text-right text-[12px] text-[var(--muted)] tabular-nums">
            笔数<strong className="mt-0.5 block text-[17px] font-semibold text-[var(--ink)]">{data.tx_count ?? 0}</strong>
          </div>
          {!hidden && <WeeklyPulse rows={data.sparkline_7d ?? []} />}
        </div>
      </div>
      <div className={`mx-3 mb-3 grid gap-px overflow-hidden rounded-[var(--radius-slot)] bg-[var(--edge)]/50 ${current ? "grid-cols-2 md:grid-cols-4" : "grid-cols-3"}`}>
        <div className={cell}>
          收入<MoneyText value={data.month_income_cents} className={`${metric} text-[var(--income)]`} />
        </div>
        <div className={cell}>
          <div className="flex flex-wrap items-baseline gap-x-2">
            支出{change !== null && <span className="text-[11px] tabular-nums">较上月 {change > 0 ? "+" : ""}{change.toFixed(1)}%</span>}
          </div>
          <MoneyText value={data.month_expense_cents} className={`${metric} text-[var(--ink)]`} />
        </div>
        <div className={cell}>
          储蓄率<strong className={`${metric} text-[var(--ink)]`}>{hidden ? "••••" : `${((data.savings_rate_bps ?? 0) / 100).toFixed(1)}%`}</strong>
        </div>
        {current && <TodayLink data={data} />}
      </div>
    </section>
  )
}

function TodayLink({ data }: { data: WidgetsBundle }) {
  const today = todayISO()
  return (
    <Link to={`/ledger?start=${today}&end=${today}`}
      className={`${cell} no-underline transition-[background-color,scale] duration-150 ease-[var(--ease-out-strong)] hover:bg-[var(--slot-hover)] active:bg-[var(--slot-hover)] motion-safe:active:scale-[0.99]`}>
      <span className="flex items-center gap-1">今天花费 <ArrowUpRight size={13} strokeWidth={1.75} /></span>
      <MoneyText value={data.today_expense_cents} className={`${metric} text-[var(--ink)]`} />
    </Link>
  )
}
