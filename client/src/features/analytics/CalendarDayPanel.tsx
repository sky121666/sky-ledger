import { Link } from "react-router-dom"
import { MoneyText } from "@/components/bento"
import type { calendarGrid } from "./calendarUtils"

type CalendarCell = ReturnType<typeof calendarGrid>["cells"][number]

function CalendarSummary({ cells, yearly }: { cells: CalendarCell[]; yearly: boolean }) {
  const activeCount = cells.filter(({ count, income, expense }) => count || income || expense).length
  const quietCount = cells.filter(({ expense }) => expense === 0).length
  return (
    <div className="my-auto space-y-2 text-center">
      <p className="font-medium">选择{yearly ? "月份" : "日期"}查看收支明细</p>
      <p className="text-xs text-[var(--muted)] tabular-nums">
        {yearly ? `共 ${activeCount} 个月有记录` : `共 ${activeCount} 天有记录 · ${quietCount} 天零支出`}
      </p>
    </div>
  )
}

export function CalendarDayPanel({ active, yearly, cells }: {
  active: CalendarCell | undefined
  yearly: boolean
  cells: CalendarCell[]
}) {
  const income = Math.max(0, active?.income ?? 0)
  const expense = Math.max(0, active?.expense ?? 0)
  const total = income + expense
  const details = active && (yearly ? `/ledger?month=${active.label}` : `/ledger?start=${active.label}&end=${active.label}`)
  return (
    <div aria-live="polite" className="flex flex-col justify-between gap-4 rounded-[var(--radius-slot)] bg-[var(--slot)]/55 p-4 text-sm">
      {active && details ? (
        <>
          <strong className="tabular-nums">{active.label} · {active.count ?? "—"} 笔</strong>
          <div className="space-y-4">
            <dl className="grid grid-cols-3 gap-2">
              {([["收入", active.income], ["支出", active.expense], ["结余", active.balance]] as const).map(([label, value]) => (
                <div key={label} className="space-y-1">
                  <dt className="text-xs text-[var(--muted)]">{label}</dt>
                  <dd className="break-all"><MoneyText value={value} /></dd>
                </div>
              ))}
            </dl>
            <div aria-hidden className="flex h-1.5 overflow-hidden rounded-full bg-[var(--slot-hover)]">
              <span className="bg-[var(--income)]" style={{ width: total ? `${100 * income / total}%` : 0 }} />
              <span className="bg-[var(--chart-expense)]" style={{ width: total ? `${100 * expense / total}%` : 0 }} />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Link className="rounded-[var(--radius-chip)] bg-[var(--card)] px-3 py-2 font-medium hover:underline" to={details}>
              {yearly ? "查看本月明细" : "查看当日明细"}
            </Link>
            {!yearly && <Link className="text-[var(--muted)] hover:underline" to={`${details}&action=quick`}>补记一笔</Link>}
          </div>
        </>
      ) : <CalendarSummary cells={cells} yearly={yearly} />}
    </div>
  )
}
