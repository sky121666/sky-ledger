import { useState } from "react"
import { SmoothAreaChart } from "@/components/bento"
import { Card, CardTitle, SegmentedControl } from "@/components/ui"
import { formatMoney } from "@/core"
import type { YearMonth } from "./api"
import { PrintTrend } from "./PrintTrend"

const metrics = { income_cents: "收入", expense_cents: "支出", balance_cents: "净额" }
type Metric = keyof typeof metrics

export function MonthlyTrend({ months, hidden }: { months: YearMonth[]; hidden: boolean }) {
  const [metric, setMetric] = useState<Metric>("balance_cents")
  return (
    <Card className="yearly-trend">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <CardTitle>月度趋势</CardTitle>
        {!hidden && <div className="yearly-screen">
          <SegmentedControl value={metric} onChange={setMetric} items={metrics} />
        </div>}
      </div>
      {!hidden && (
        <div className="yearly-screen mb-2" aria-hidden>
          <SmoothAreaChart rows={months} field={metric} height={180} />
        </div>
      )}
      {!hidden && <PrintTrend months={months} />}
      <table data-testid="yearly-months" aria-label="月度收支（元）"
        className="w-full table-fixed text-right text-[13.5px] max-md:text-[12px]">
        <thead className="text-[var(--muted)]">
          <tr>
            <th scope="col" className="w-[12%] py-2 text-left font-medium">月份</th>
            {Object.values(metrics).map((title) => <th key={title} scope="col" className="font-medium">{title}（元）</th>)}
          </tr>
        </thead>
        <tbody>
          {months.map((row, i) => (
            <tr key={row.label} className="border-t border-[var(--edge)]">
              <th scope="row" className="py-2.5 text-left font-medium">{i + 1} 月</th>
              <td className="pl-1">{hidden ? "****" : formatMoney(row.income_cents, false)}</td>
              <td className="pl-1">{hidden ? "****" : formatMoney(row.expense_cents, false)}</td>
              <td className="pl-1 font-semibold">{hidden ? "****" : formatMoney(row.balance_cents, false)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  )
}
