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
            {hasIncome && <span data-pulse-income="true" className="size-1.5 justify-self-center rounded-full bg-[var(--accent)]" />}
            <span data-pulse-expense="true" style={{ height }}
              className={`row-start-2 self-end rounded-[var(--radius-chip)] ${expense ? "bg-[var(--muted)]/60" : "bg-[var(--slot-hover)]"}`} />
          </div>
        )
      })}
    </div>
  )
}

export function WorkspaceOverview({ data, current }: { data: WidgetsBundle; current: boolean }) {
  const hidden = useApp().prefs.hide_amounts
  return (
    <section aria-label={current ? "今日概览" : "月度概览"} className="border-b border-[var(--edge)] px-1 py-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 md:gap-x-8 lg:gap-x-12 text-xs text-[var(--muted)]">
        <div className="min-w-0 max-w-full max-md:flex-[1_1_50%]">
          {current ? "本月结余" : "月结余"}
          <MoneyText big value={data.month_balance_cents} className="mt-1 text-[clamp(32px,5vw,52px)] wrap-anywhere text-[var(--ink)]" />
        </div>
        {current && <TodayLink data={data} />}
        <div className="flex flex-wrap gap-x-5 gap-y-2 tabular-nums max-md:flex-[1_1_14rem]">
          {([["收入", data.month_income_cents], ["支出", data.month_expense_cents]] as const).map(([label, amount]) => (
            <div key={label}>{label}<MoneyText value={amount} className="mt-1 block text-base wrap-anywhere text-[var(--ink)]" /></div>
          ))}
          <div>储蓄率<strong className="mt-1 block text-base text-[var(--ink)]">{hidden ? "••••" : `${((data.savings_rate_bps ?? 0) / 100).toFixed(1)}%`}</strong></div>
          <div>笔数<strong className="mt-1 block text-base text-[var(--ink)]">{data.tx_count ?? 0}</strong></div>
        </div>
        {!hidden && <WeeklyPulse rows={data.sparkline_7d ?? []} />}
      </div>
    </section>
  )
}

function TodayLink({ data }: { data: WidgetsBundle }) {
  const today = todayISO()
  return (
    <Link to={`/ledger?start=${today}&end=${today}`}
      className="flex min-w-0 flex-col gap-1 rounded-[var(--radius-slot)] px-3 py-2.5 no-underline transition-colors hover:bg-[var(--slot)]">
      <span className="flex items-center gap-1 font-medium text-[var(--muted)]">今天花费 <ArrowUpRight size={13} /></span>
      <MoneyText value={data.today_expense_cents} className="text-[clamp(18px,4.7vw,26px)] leading-tight font-bold wrap-anywhere text-[var(--ink)]" />
    </Link>
  )
}
