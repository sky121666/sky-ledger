import { useIsMobile } from "@/lib/useScrollFold"
import { useMemo, useState } from "react"
import { todayISO } from "@/core"
import type { AnalyticsOverview, TrendPoint } from "@/types/api"
import { BentoCard, MoneyText, RoundedBarChart, SmoothAreaChart } from "@/components/bento"
import { Button, SegmentedControl } from "@/components/ui"
import type { AnalyticsFlowType } from "./api"

type ChartMode = "curve" | "bar"
const MODE_ITEMS: Record<ChartMode, string> = { curve: "曲线", bar: "柱图" }
const FLOW_ITEMS: Record<AnalyticsFlowType, string> = { expense: "支出", income: "收入" }
const compactSeg = "p-0.5 [&>button]:min-h-7 [&>button]:px-2.5 [&>button]:text-xs"

export function TrendBentoCard({
  rows,
  overview,
  isError,
  onRetry,
}: {
  rows: TrendPoint[]
  overview?: AnalyticsOverview
  isError?: boolean
  onRetry?: () => void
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
  const meanField = mode === "bar" ? "expense_cents" : field
  const meanCents = displayRows.length >= 2
    ? Math.round(displayRows.reduce((sum, row) => sum + Number(row[meanField] ?? 0), 0) / displayRows.length)
    : 0
  const meanIsIncome = mode === "curve" && metric === "income"
  const average = !hovered && meanCents > 0 && (
    <span className="inline-flex items-center gap-1.5 text-[11.5px] tabular-nums text-[var(--muted)]">
      <span aria-hidden className="w-3 border-t border-dashed border-current opacity-80" />
      {mode === "bar" ? `${avgPrefix}支出` : avgPrefix}{" "}
      <MoneyText
        value={meanIsIncome ? meanCents : -meanCents}
        signed={meanIsIncome}
        className={`font-semibold ${meanIsIncome ? "text-[var(--income)]" : "text-[var(--danger)]"}`}
      />
    </span>
  )
  const activeColor = metric === "income" ? "var(--income)" : "var(--danger)"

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
          className={compactSeg}
        />
      }
    >
      {isError && !displayRows.length ? (
        <div className="flex flex-col items-center justify-center gap-3 py-6 text-sm" style={{ height: chartHeight }}>
          <p>收支趋势暂不可用</p>
          <Button variant="secondary" size="sm" onClick={onRetry}>重试</Button>
        </div>
      ) : mode === "curve" ? (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <SegmentedControl
              value={metric}
              onChange={(next) => {
                setMetric(next)
                setHovered(null)
              }}
              items={FLOW_ITEMS}
              className={compactSeg}
            />
            <div className="flex flex-wrap items-baseline gap-2">
              {hovered ? (
                <>
                  <span className="text-[12px] font-medium tabular-nums text-[var(--muted)]">
                    {hovered.label || hovered.date}
                  </span>
                  <MoneyText
                    value={metric === "expense" && hovered[field] > 0 ? -hovered[field] : hovered[field]}
                    signed={metric === "income" && hovered[field] > 0}
                    className={`text-[16px] ${
                      hovered[field] > 0
                        ? (metric === "income" ? "text-[var(--income)]" : "text-[var(--danger)]")
                        : "text-[var(--ink)]"
                    }`}
                  />
                </>
              ) : average}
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
                {hovered && (
                  <MoneyText
                    value={hovered.income_cents}
                    signed={hovered.income_cents > 0}
                    className={hovered.income_cents > 0 ? "text-[var(--income)]" : "text-[var(--ink)]"}
                  />
                )}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-[var(--danger)]" aria-hidden="true" />
                <span>支出</span>
                {hovered && (
                  <MoneyText
                    value={hovered.expense_cents > 0 ? -hovered.expense_cents : hovered.expense_cents}
                    className={hovered.expense_cents > 0 ? "text-[var(--danger)]" : "text-[var(--ink)]"}
                  />
                )}
              </span>
            </div>
          </div>
          <RoundedBarChart rows={displayRows} height={chartHeight} onHoverPoint={setHovered} />
        </div>
      )}
    </BentoCard>
  )
}
