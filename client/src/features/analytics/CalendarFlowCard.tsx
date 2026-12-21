import { useState } from "react"
import { Link } from "react-router-dom"
import { todayISO, useApp } from "@/core"
import { BentoCard, MoneyText } from "@/components/bento"
import type { TrendPoint } from "@/types/api"
import type { AnalyticsPeriod } from "./api"
import { calendarGrid, compactAmount } from "./calendarUtils"

const weekdays = ["一", "二", "三", "四", "五", "六", "日"]

export function CalendarFlowCard({ period, monthValue, rows, loading, failed }: {
  period: AnalyticsPeriod
  monthValue: string
  rows: TrendPoint[]
  loading?: boolean
  failed?: boolean
}) {
  const [selected, setSelected] = useState("")
  const hidden = useApp().prefs.hide_amounts
  const yearly = period === "year"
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
  const { cells, offset, peak } = calendarGrid(period, monthValue, rows)
  const active = cells.find((cell) => cell.label === selected)
  const amount = (value: number) => hidden ? "****" : compactAmount(value)

  return (
    <BentoCard span={12} title="收支日历" className="min-w-0"
      action={<span className="text-xs text-[var(--muted)]">底色越深，支出越高</span>}>
      <div className={yearly ? "grid grid-cols-3 gap-2 sm:grid-cols-4" : "grid grid-cols-7 gap-1 sm:gap-2"}>
        {!yearly && weekdays.map((day) => (
          <span key={day} className="pb-1 text-center text-xs text-[var(--muted)]">周{day}</span>
        ))}
        {Array.from({ length: offset }, (_, i) => <span key={i} aria-hidden />)}
        {cells.map(({ label, income, expense, count }, i) => {
          const current = label === (yearly ? today.slice(0, 7) : today)
          const intensity = 3 + 15 * Math.sqrt(Math.max(0, expense) / peak)
          return (
            <button key={label} type="button" aria-pressed={selected === label}
              aria-current={current ? "date" : undefined}
              aria-label={`${label} 收入 ${amount(income)} 支出 ${amount(expense)} ${count ?? "—"} 笔`}
              onClick={() => setSelected(label)}
              style={{ backgroundColor: `color-mix(in srgb, var(--ink) ${intensity}%, var(--card))` }}
              className="min-w-0 cursor-pointer rounded-lg px-0.5 py-2 text-[10px] tabular-nums hover:ring-1 hover:ring-[var(--muted)] aria-[current=date]:ring-1 aria-[current=date]:ring-[var(--accent)] aria-pressed:outline-2 aria-pressed:outline-[var(--ink)] sm:rounded-xl sm:px-2 sm:text-xs">
              <span className="block text-sm font-semibold">{i + 1}{yearly && "月"}</span>
              <span className="block truncate text-[var(--income)]">收{amount(income)}</span>
              <span className="block truncate">支{amount(expense)}</span>
              {yearly && <span className="block truncate text-[var(--muted)]">{count ?? "—"} 笔</span>}
            </button>
          )
        })}
      </div>
      <div aria-live="polite" className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl bg-[var(--slot)] p-3 text-sm break-all">
        {active ? (
          <>
            <span className="font-medium">{active.label} · {active.count ?? "—"} 笔</span>
            <span>收入 <MoneyText value={active.income} /></span>
            <span>支出 <MoneyText value={active.expense} /></span>
            <span>结余 <MoneyText value={active.balance} /></span>
            <Link className="ml-auto rounded-full bg-[var(--card)] px-3 py-2 font-medium hover:underline"
              to={yearly ? `/ledger?month=${active.label}` : `/ledger?start=${active.label}&end=${active.label}`}>
              {yearly ? "查看本月明细" : "查看当日明细"}
            </Link>
          </>
        ) : <span className="text-[var(--muted)]">选择{yearly ? "月份" : "日期"}查看收支明细</span>}
      </div>
    </BentoCard>
  )
}
