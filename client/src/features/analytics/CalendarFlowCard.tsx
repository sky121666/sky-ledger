import { useEffect, useState } from "react"
import { Link } from "react-router-dom"
import { todayISO, useApp } from "@/core"
import { BentoCard, MoneyText } from "@/components/bento"
import type { TrendPoint } from "@/types/api"
import type { AnalyticsPeriod } from "./api"
import { formatMoney } from "@/lib/utils"
import { calendarGrid } from "./calendarUtils"

const weekdays = ["一", "二", "三", "四", "五", "六", "日"]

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
        className={`motion-safe:transition-opacity ${refreshing ? "opacity-60" : ""}`}>
        <div className={yearly ? "grid grid-cols-3 gap-2 sm:grid-cols-4" : "grid grid-cols-7 gap-1 sm:gap-2"}>
          {!yearly && weekdays.map((day) => (
            <span key={day} className="pb-1 text-center text-xs text-[var(--muted)]">周{day}</span>
          ))}
          {Array.from({ length: offset }, (_, i) => <span key={i} aria-hidden />)}
          {cells.map(({ label, income, expense, balance, count }, i) => {
            const current = label === (yearly ? today.slice(0, 7) : today)
            const intensity = [3, 10, 18, 27][Math.ceil(3 * Math.sqrt(Math.max(0, expense) / peak))]
            return (
              <button key={label} type="button" aria-pressed={selected === label}
                aria-current={current ? "date" : undefined}
                aria-label={`${label} 收入 ${amount(income)} 支出 ${amount(expense)} 结余 ${amount(balance)} ${count ?? "—"} 笔`}
                onClick={() => setSelected(label)}
                style={{ backgroundColor: `color-mix(in srgb, var(--accent) ${intensity}%, var(--card))` }}
                className="relative min-w-0 cursor-pointer rounded-[var(--radius-slot)] py-3 text-sm font-medium tabular-nums hover:ring-1 hover:ring-[var(--muted)] aria-[current=date]:ring-1 aria-[current=date]:ring-[var(--accent)] aria-pressed:outline-2 aria-pressed:outline-[var(--ink)]">
                {i + 1}{yearly && "月"}
                {income > 0 && <span aria-hidden className="absolute bottom-1 left-1/2 size-1 -translate-x-1/2 rounded-full bg-[var(--income)]" />}
              </button>
            )
          })}
        </div>
        <div aria-live="polite" className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-[var(--radius-slot)] bg-[var(--slot)] p-3 text-sm break-all">
          {active ? (
            <>
              <span className="font-medium">{active.label} · {active.count ?? "—"} 笔</span>
              <span>收入 <MoneyText value={active.income} /></span>
              <span>支出 <MoneyText value={active.expense} /></span>
              <span>结余 <MoneyText value={active.balance} /></span>
              <Link className="ml-auto rounded-[var(--radius-chip)] bg-[var(--card)] px-3 py-2 font-medium hover:underline"
                to={yearly ? `/ledger?month=${active.label}` : `/ledger?start=${active.label}&end=${active.label}`}>
                {yearly ? "查看本月明细" : "查看当日明细"}
              </Link>
            </>
          ) : <span className="text-[var(--muted)]">选择{yearly ? "月份" : "日期"}查看收支明细</span>}
        </div>
      </div>
    </BentoCard>
  )
}
