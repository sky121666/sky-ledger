import { lazy, Suspense, useState } from "react"
import { useSearchParams } from "react-router-dom"
import { monthISO } from "@/core"
import { ToolOverflowMenu } from "@/tools/Shortcuts"
import { BentoGrid, BentoSkeleton, PageTopBar } from "@/components/bento"
import { SegmentedControl, useDelayedFlag } from "@/components/ui"
import { AnalyticsSummaryRow } from "./AnalyticsSummaryRow"
import {
  useAnalyticsCategoriesQuery,
  useAnalyticsOverview,
  useAnalyticsTrend,
  type AnalyticsFlowType,
  type AnalyticsPeriod,
} from "./api"
import { CategoryDonutCard } from "./CategoryDonutCard"
import { TrendBentoCard } from "./TrendBentoCard"
import { AnalyticsCustomBar, AnalyticsRangeControls, rangeError, recentRange } from "./AnalyticsRangeControls"

const VIEW_ITEMS = { overview: "概览", flow: "流向", calendar: "日历", networth: "净值", tags: "标签" } as const
type AnalyticsView = keyof typeof VIEW_ITEMS
const AnalyticsSubView = lazy(() => import("./AnalyticsPanels").then(m => ({ default: m.AnalyticsSubView })))

function parseView(raw: string | null): AnalyticsView {
  if (raw === "wealth") return "networth"
  if (raw === "cashflow") return "flow"
  if (raw === "flow" || raw === "calendar" || raw === "networth" || raw === "tags") return raw
  return "overview"
}

export function Analytics() {
  const [searchParams, setSearchParams] = useSearchParams()
  const view = parseView(searchParams.get("view"))
  const raw = searchParams.get("period")
  const period = raw === "year" || raw === "custom" ? raw : "month"
  const recent = recentRange(30)
  const range = {
    start: searchParams.get("start") ?? recent.start,
    end: searchParams.get("end") ?? recent.end,
  }
  const paramMonth = searchParams.get("month") || ""
  const monthValue = /^\d{4}-(0[1-9]|1[0-2])$/.test(paramMonth) ? paramMonth : monthISO()

  function update(key: string, value: string | null) {
    const qs = new URLSearchParams(searchParams)
    if (value === null) qs.delete(key)
    else qs.set(key, value)
    setSearchParams(qs, { replace: true })
  }
  const setView = (next: AnalyticsView) => update("view", next === "overview" ? null : next)
  function setPeriod(next: AnalyticsPeriod, dates = range) {
    const qs = new URLSearchParams(searchParams)
    if (next === "month") qs.delete("period")
    else qs.set("period", next)
    for (const key of ["start", "end"] as const) {
      if (next === "custom") qs.set(key, dates[key])
      else qs.delete(key)
    }
    setSearchParams(qs, { replace: true })
  }
  const filters: PeriodProps = { period, monthValue, ...(period === "custom" ? range : {}) }

  return (
    <>
      <PageTopBar title="统计">
        <AnalyticsRangeControls period={period} monthValue={monthValue}
          onPeriod={setPeriod} onMonth={value => update("month", value)} />
        <ToolOverflowMenu items={["ask", "report", "forecast", "yearly"]} month={monthValue} />
      </PageTopBar>

      {period === "custom" && (
        <AnalyticsCustomBar range={range} onRange={dates => setPeriod("custom", dates)} />
      )}

      <div className="mb-4">
        <SegmentedControl value={view} onChange={setView} items={VIEW_ITEMS}
          className="sky-seg-mobile-full" />
      </div>
      {period === "custom" && rangeError(range) ? null : view === "overview" ? (
        <AnalyticsOverview {...filters} />
      ) : (
        <Suspense fallback={<BentoSkeleton />}>
          <AnalyticsSubView view={view} {...filters} onSwitchMonth={() => setPeriod("month")} />
        </Suspense>
      )}
    </>
  )
}

type PeriodProps = { period: AnalyticsPeriod; monthValue: string; start?: string; end?: string }

function AnalyticsOverview({ period, monthValue, start, end }: PeriodProps) {
  const [flowType, setFlowType] = useState<AnalyticsFlowType>("expense")
  const { data, isLoading, isError, refetch } = useAnalyticsOverview(period, monthValue, start, end)
  const trend = useAnalyticsTrend(period, monthValue, start, end)
  const trendRows = trend.data?.items ?? []
  // 趋势卡按 period 选择均值单位，自定义区间沿用接口实际返回的日或月粒度。
  const chartPeriod: "month" | "year" | undefined = data?.period === "custom"
    ? (trendRows[0]?.label?.length === 7 ? "year" : "month") : data?.period
  const chartOverview = data && chartPeriod ? { ...data, period: chartPeriod } : undefined
  const expenseCategories = useAnalyticsCategoriesQuery(period, monthValue, "expense", start, end)
  const incomeCategories = useAnalyticsCategoriesQuery(period, monthValue, "income", start, end)
  const categories = flowType === "income" ? incomeCategories : expenseCategories
  const showSkeleton = useDelayedFlag(isLoading && !data, 240, 360)
  if (showSkeleton) return <BentoSkeleton />
  if (isLoading && !data) return <div className="min-h-[560px]" />
  return (
    <BentoGrid>
      <AnalyticsSummaryRow overview={data} isError={isError} onRetry={() => void refetch()} period={period} start={start} end={end} />
      <TrendBentoCard rows={trendRows} overview={chartOverview} />
      <CategoryDonutCard
        rows={categories.data?.items ?? []}
        isError={categories.isError}
        onRetry={() => void categories.refetch()}
        totalCents={categories.data?.total_cents ?? 0}
        flowType={flowType}
        onFlowTypeChange={setFlowType}
        period={period}
        monthValue={monthValue} start={start} end={end}
      />
    </BentoGrid>
  )
}
