import { useIsMobile } from "@/lib/useScrollFold"
import { useMemo, useState } from "react"
import { todayISO } from "@/core"
import type { AnalyticsOverview, TrendPoint } from "@/types/api"
import { BentoCard, MoneyText, RoundedBarChart, SmoothAreaChart } from "@/components/bento"
import { SegmentedControl } from "@/components/ui"
import type { AnalyticsFlowType } from "./api"

type ChartMode = "curve" | "bar"
const MODE_ITEMS: Record<ChartMode, string> = { curve: "曲线", bar: "柱图" }
const FLOW_ITEMS: Record<AnalyticsFlowType, string> = { expense: "支出", income: "收入" }

export function TrendBentoCard({
  rows,
  overview,
}: {
  rows: TrendPoint[]
  overview?: AnalyticsOverview
}) {
  const isMobile = useIsMobile()
  const [mode, setMode] = useState<ChartMode>("curve")
  const [metric, setMetric] = useState<AnalyticsFlowType>("expense")
  const [hovered, setHovered] = useState<TrendPoint | null>(null)
  const displayRows = useMemo(() => {
    const today = todayISO()
    if (overview?.period === "month" && overview.value === today.slice(0, 7)) {
      const upToToday = rows.filter((r) => (r.label || r.date || "") <= today)
      return upToToday.length >= 2 ? upToToday : rows.slice(0, 2)
    }
    return rows
  }, [rows, overview?.period, overview?.value])

  const chartHeight = isMobile ? 224 : 320
  const avgPrefix = overview?.period === "year" ? "月均" : "日均"
  const field = metric === "income" ? "income_cents" : "expense_cents"
  const activeValue = hovered ? hovered[field] : overview?.[field]
  const meanField = mode === "bar" ? "expense_cents" : field
  const meanCents = displayRows.length >= 2
    ? Math.round(displayRows.reduce((sum, row) => sum + Number(row[meanField] ?? 0), 0) / displayRows.length)
    : 0
  const average = !hovered && meanCents > 0 && (
    <span className="inline-flex items-center gap-1.5 text-[11.5px] tabular-nums text-[var(--muted)]">
      <span aria-hidden className="w-3 border-t border-dashed border-current opacity-80" />
      {mode === "bar" ? `${avgPrefix}支` : avgPrefix} <MoneyText value={meanCents} className="font-semibold text-[var(--ink-secondary)]" />
    </span>
  )
  const activeColor = metric === "income" ? "var(--income)" : "var(--chart-expense)"

  return (
    <BentoCard
      span={7}
      title="收支趋势"
      action={
        <SegmentedControl
          value={mode}
          onChange={(next) => {
            setMode(next)
            setHovered(null)
          }}
          items={MODE_ITEMS}
        />
      }
    >
      {mode === "curve" ? (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <SegmentedControl
              value={metric}
              onChange={(next) => {
                setMetric(next)
                setHovered(null)
              }}
              items={FLOW_ITEMS}
            />
            <div className="flex flex-wrap items-baseline gap-2">
              <span className="text-[12px] font-medium tabular-nums text-[var(--muted)]">
                {hovered ? hovered.label || hovered.date : "本期合计"}
              </span>
              <MoneyText
                value={activeValue}
                className={metric === "income" ? "text-[16px] text-[var(--income)]" : "text-[16px] text-[var(--ink)]"}
              />
              {average}
            </div>
          </div>
          <SmoothAreaChart
            rows={displayRows}
            field={field}
            height={chartHeight}
            color={activeColor}
            onHoverPoint={setHovered}
          />
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] font-medium text-[var(--muted)]">
            <span className="tabular-nums">{hovered ? hovered.label || hovered.date : "本期收支"}</span>
            <div className="flex flex-wrap items-center gap-4">
              {average}
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-[var(--income)]" aria-hidden="true" />
                <span>收入</span>
                {hovered && <MoneyText value={hovered.income_cents} className="text-[var(--income)]" />}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-[var(--chart-expense)]" aria-hidden="true" />
                <span>支出</span>
                {hovered && <MoneyText value={hovered.expense_cents} className="text-[var(--ink)]" />}
              </span>
            </div>
          </div>
          <RoundedBarChart rows={displayRows} height={chartHeight} onHoverPoint={setHovered} />
        </div>
      )}
    </BentoCard>
  )
}
