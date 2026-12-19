import { useState } from "react"
import type { AnalyticsOverview, TrendPoint } from "@/types/api"
import { BentoCard, MoneyText, RoundedBarChart, SmoothAreaChart } from "@/components/bento"
import { SegmentedControl } from "@/components/ui"
import type { AnalyticsFlowType } from "./api"

type ChartMode = "curve" | "bar"

const MODE_ITEMS: Record<ChartMode, string> = {
  curve: "曲线",
  bar: "柱图",
}

const FLOW_ITEMS: Record<AnalyticsFlowType, string> = {
  expense: "支出",
  income: "收入",
}

export function TrendBentoCard({
  rows,
  overview,
}: {
  rows: TrendPoint[]
  overview?: AnalyticsOverview
}) {
  const [mode, setMode] = useState<ChartMode>("curve")
  const [metric, setMetric] = useState<AnalyticsFlowType>("expense")

  const activeValue = metric === "income" ? overview?.income_cents : overview?.expense_cents
  const activeColor = metric === "income" ? "var(--accent)" : "var(--ink)"

  return (
    <BentoCard
      span={7}
      title="收支趋势"
      action={<SegmentedControl value={mode} onChange={setMode} items={MODE_ITEMS} />}
    >
      {mode === "curve" ? (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <SegmentedControl value={metric} onChange={setMetric} items={FLOW_ITEMS} />
            <MoneyText value={activeValue} className="text-[15px] text-[var(--ink)]" />
          </div>
          <SmoothAreaChart
            rows={rows}
            field={metric === "income" ? "income_cents" : "expense_cents"}
            height={340}
            color={activeColor}
          />
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-end gap-4 text-[12px] font-medium text-[var(--muted)]">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-[var(--accent)]" aria-hidden="true" />
              收入
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-[var(--ink)]/28" aria-hidden="true" />
              支出
            </span>
          </div>
          <RoundedBarChart rows={rows} height={340} />
        </div>
      )}
    </BentoCard>
  )
}
