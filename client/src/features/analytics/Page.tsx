import { useIsMobile } from "@/lib/useScrollFold"
import { useState } from "react"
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
import { CashFlowSankeyCard } from "./CashFlowSankeyCard"
import { CalendarFlowCard } from "./CalendarFlowCard"
import { NetWorthHistoryCard } from "./NetWorthHistoryCard"
import { TagAnalyticsCard } from "./TagAnalyticsCard"
import { CategoryDonutCard } from "./CategoryDonutCard"
import { TrendBentoCard } from "./TrendBentoCard"

const VIEW_ITEMS = { overview: "收支概览", flow: "流向与日历", wealth: "净值与标签" }

const PERIOD_ITEMS: Record<AnalyticsPeriod, string> = {
  month: "月度",
  year: "年度",
}

export function Analytics() {
  const isMobile = useIsMobile()
  const [searchParams, setSearchParams] = useSearchParams()
  const requested = searchParams.get("view")
  const view = requested === "flow" || requested === "wealth" ? requested : "overview"
  const setView = (next: keyof typeof VIEW_ITEMS) => {
    const qs = new URLSearchParams(searchParams)
    if (next === "overview") qs.delete("view")
    else qs.set("view", next)
    setSearchParams(qs, { replace: true })
  }
  const period = searchParams.get("period") === "year" ? "year" : "month"
  const setPeriod = (next: AnalyticsPeriod) => {
    const qs = new URLSearchParams(searchParams)
    if (next === "year") qs.set("period", next)
    else qs.delete("period")
    setSearchParams(qs, { replace: true })
  }
  const paramMonth = searchParams.get("month") || ""
  const monthValue = /^\d{4}-\d{2}$/.test(paramMonth) ? paramMonth : monthISO()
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

  const viewControls = (
    <SegmentedControl value={view} onChange={setView} items={VIEW_ITEMS}
      className={isMobile ? "flex w-full [&>button]:flex-1 [&>button]:px-1.5 [&>button]:text-[12.5px]" : undefined} />
  )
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
        {!isMobile && viewControls}
        {periodControls}
        <ToolOverflowMenu items={["insights", "yearly"]} month={monthValue} />
      </PageTopBar>
      {isMobile && <div className="mb-3.5">{viewControls}</div>}

      {showSkeleton ? (
        <BentoSkeleton />
      ) : isLoading && !data ? (
        <div className="min-h-[560px]" />
      ) : (
        <BentoGrid>
          {view === "overview" && (
            <>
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
            </>
          )}
          {view === "flow" && (
            <>
              <CashFlowSankeyCard
                incomeRows={incomeCategories.items}
                expenseRows={expenseCategories.items}
                period={period}
                monthValue={monthValue}
              />
              <CalendarFlowCard
                period={period}
                monthValue={monthValue}
                rows={trendRows}
                loading={trend.isPending && !trend.data}
                refreshing={trend.isPlaceholderData}
                failed={trend.isError && !trend.data}
              />
            </>
          )}
          {view === "wealth" && (
            <>
              <NetWorthHistoryCard period={period} monthValue={monthValue} />
              <TagAnalyticsCard period={period} monthValue={monthValue} />
            </>
          )}
        </BentoGrid>
      )}
    </>
  )
}
