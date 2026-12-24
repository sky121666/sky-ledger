import { lazy, Suspense, useState } from "react"
import { useSearchParams } from "react-router-dom"
import { monthISO } from "@/core"
import { ToolOverflowMenu } from "@/tools/Shortcuts"
import { BentoGrid, BentoSkeleton, PageTopBar } from "@/components/bento"
import { MonthPicker, SegmentedControl, Select, useDelayedFlag } from "@/components/ui"
import { AnalyticsSummaryRow } from "./AnalyticsSummaryRow"
import {
  getYearOptions,
  useAnalyticsCategories,
  useAnalyticsOverview,
  useAnalyticsTrend,
  type AnalyticsFlowType,
  type AnalyticsPeriod,
} from "./api"
import { CategoryDonutCard } from "./CategoryDonutCard"
import { TrendBentoCard } from "./TrendBentoCard"

const PERIOD_ITEMS: Record<AnalyticsPeriod, string> = {
  month: "月度",
  year: "年度",
}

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
  const period = searchParams.get("period") === "year" ? "year" : "month"
  const paramMonth = searchParams.get("month") || ""
  const monthValue = /^\d{4}-(0[1-9]|1[0-2])$/.test(paramMonth) ? paramMonth : monthISO()

  function update(key: string, value: string | null) {
    const qs = new URLSearchParams(searchParams)
    if (value === null) qs.delete(key)
    else qs.set(key, value)
    setSearchParams(qs, { replace: true })
  }
  const setView = (next: AnalyticsView) => update("view", next === "overview" ? null : next)
  const setPeriod = (next: AnalyticsPeriod) => update("period", next === "month" ? null : next)
  const setMonthValue = (next: string) => update("month", next)
  const yearOptions = getYearOptions(monthValue.slice(0, 4))

  const periodControls = (
    <>
      <SegmentedControl value={period} onChange={setPeriod} items={PERIOD_ITEMS} />
      {period === "year" ? (
        <Select
          value={monthValue.slice(0, 4)}
          onValueChange={(y) => setMonthValue(`${y}${monthValue.slice(4) || "-01"}`)}
          options={yearOptions}
          ariaLabel="选择年份"
          className="h-9 w-[108px] rounded-[var(--radius-slot)] text-[13.5px] font-medium tabular-nums max-md:h-11"
        />
      ) : (
        <MonthPicker value={monthValue} onChange={setMonthValue} className="max-sm:gap-1 max-sm:px-2" />
      )}
    </>
  )

  return (
    <>
      <PageTopBar title="统计">
        {periodControls}
        <ToolOverflowMenu items={["ask", "report", "forecast", "yearly"]} month={monthValue} />
      </PageTopBar>

      <div className="mb-4">
        <SegmentedControl value={view} onChange={setView} items={VIEW_ITEMS}
          className="max-md:flex max-md:w-full max-md:[&>button]:flex-1 max-md:[&>button]:px-1" />
      </div>
      {view === "overview" ? (
        <AnalyticsOverview period={period} monthValue={monthValue} />
      ) : (
        <Suspense fallback={<BentoSkeleton />}>
          <AnalyticsSubView view={view} period={period} monthValue={monthValue} />
        </Suspense>
      )}
    </>
  )
}

function AnalyticsOverview({ period, monthValue }: { period: AnalyticsPeriod; monthValue: string }) {
  const [flowType, setFlowType] = useState<AnalyticsFlowType>("expense")
  const { data, isLoading } = useAnalyticsOverview(period, monthValue)
  const trend = useAnalyticsTrend(period, monthValue)
  const trendRows = trend.data?.items ?? []
  const expenseCategories = useAnalyticsCategories(period, monthValue, "expense")
  const incomeCategories = useAnalyticsCategories(period, monthValue, "income")
  const categoryData = flowType === "income" ? incomeCategories : expenseCategories
  const showSkeleton = useDelayedFlag(isLoading && !data, 240, 360)
  if (showSkeleton) return <BentoSkeleton />
  if (isLoading && !data) return <div className="min-h-[560px]" />
  return (
    <BentoGrid>
      <AnalyticsSummaryRow overview={data} period={period} />
      <TrendBentoCard rows={trendRows} overview={data} />
      <CategoryDonutCard
        rows={categoryData.items}
        totalCents={categoryData.total_cents}
        flowType={flowType}
        onFlowTypeChange={setFlowType}
        period={period}
        monthValue={monthValue}
      />
    </BentoGrid>
  )
}
