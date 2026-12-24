import { useState } from "react"
import { Navigate, useSearchParams } from "react-router-dom"
import { monthISO } from "@/core"
import { RelatedTools, ToolOverflowMenu } from "@/tools/Shortcuts"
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

export function Analytics() {
  const [params] = useSearchParams()
  const view = params.get("view")
  if (view === "flow" || view === "wealth") {
    const search = new URLSearchParams(params)
    search.delete("view")
    const pathname = view === "flow" ? "/tools/cashflow" : "/tools/networth"
    return <Navigate replace to={{ pathname, search: search.toString() }} />
  }
  return <AnalyticsOverview />
}

function AnalyticsOverview() {
  const [searchParams, setSearchParams] = useSearchParams()
  const period = searchParams.get("period") === "year" ? "year" : "month"
  const setPeriod = (next: AnalyticsPeriod) => {
    const qs = new URLSearchParams(searchParams)
    if (next === "year") qs.set("period", next)
    else qs.delete("period")
    setSearchParams(qs, { replace: true })
  }
  const paramMonth = searchParams.get("month") || ""
  const monthValue = /^\d{4}-(0[1-9]|1[0-2])$/.test(paramMonth) ? paramMonth : monthISO()
  const [flowType, setFlowType] = useState<AnalyticsFlowType>("expense")

  const setMonthValue = (next: string) => {
    const qs = new URLSearchParams(searchParams)
    qs.set("month", next)
    setSearchParams(qs, { replace: true })
  }

  const { data, isLoading } = useAnalyticsOverview(period, monthValue)
  const trend = useAnalyticsTrend(period, monthValue)
  const trendRows = trend.data?.items ?? []
  const expenseCategories = useAnalyticsCategories(period, monthValue, "expense")
  const incomeCategories = useAnalyticsCategories(period, monthValue, "income")
  const categoryData = flowType === "income" ? incomeCategories : expenseCategories
  const yearOptions = getYearOptions(monthValue.slice(0, 4))
  const showSkeleton = useDelayedFlag(isLoading && !data, 240, 360)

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

      {showSkeleton ? (
        <BentoSkeleton />
      ) : isLoading && !data ? (
        <div className="min-h-[560px]" />
      ) : (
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
      )}
      <RelatedTools title="专项分析" items={["cashflow", "calendar", "networth", "tags"]} month={monthValue} annual={period === "year"} />
    </>
  )
}
