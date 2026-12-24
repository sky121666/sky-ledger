import { useIsFetching } from "@tanstack/react-query"
import { useSearchParams } from "react-router-dom"
import { monthISO } from "@/core"
import { BentoGrid, BentoSkeleton, PageTopBar } from "@/components/bento"
import { MonthPicker, SegmentedControl, Select, useDelayedFlag } from "@/components/ui"
import { buildAnalyticsQuery, getYearOptions, useAnalyticsCategories, useAnalyticsTrend, type AnalyticsPeriod } from "./api"
import { CashFlowSankeyCard } from "./CashFlowSankeyCard"
import { CalendarFlowCard } from "./CalendarFlowCard"
import { NetWorthHistoryCard } from "./NetWorthHistoryCard"
import { TagAnalyticsCard } from "./TagAnalyticsCard"

const periods = { month: "月度", year: "年度" }

function useAnalyticsPeriod() {
  const [params, setParams] = useSearchParams()
  const period: AnalyticsPeriod = params.get("period") === "year" ? "year" : "month"
  const month = params.get("month") ?? ""
  const monthValue = /^\d{4}-\d{2}$/.test(month) ? month : monthISO()
  function update(key: string, value: string) {
    const next = new URLSearchParams(params)
    if (key === "period" && value === "month") next.delete(key)
    else next.set(key, value)
    setParams(next, { replace: true })
  }
  return {
    period, monthValue,
    setPeriod: (next: AnalyticsPeriod) => update("period", next),
    setMonthValue: (next: string) => update("month", next),
  }
}

function AnalyticsToolHeader({ title, period, setPeriod, monthValue, setMonthValue }:
  ReturnType<typeof useAnalyticsPeriod> & { title: string }) {
  return (
    <PageTopBar title={title}>
      <SegmentedControl value={period} onChange={setPeriod} items={periods} />
      {period === "year" ? (
        <Select
          value={monthValue.slice(0, 4)}
          onValueChange={(year) => setMonthValue(year + monthValue.slice(4))}
          options={getYearOptions(monthValue.slice(0, 4))}
          ariaLabel="选择年份"
          className="h-9 w-[108px] rounded-[var(--radius-slot)] text-[13.5px] font-medium tabular-nums max-md:h-11"
        />
      ) : (
        <MonthPicker value={monthValue} onChange={setMonthValue} className="max-sm:gap-1 max-sm:px-2" />
      )}
    </PageTopBar>
  )
}

export function CashFlowTool() {
  const controls = useAnalyticsPeriod()
  const { period, monthValue } = controls
  const expense = useAnalyticsCategories(period, monthValue, "expense")
  const income = useAnalyticsCategories(period, monthValue, "income")
  const prefix = `analytics/categories${buildAnalyticsQuery(period, monthValue)}&type=`
  const loading = useIsFetching({
    predicate: ({ queryKey, state }) => state.status === "pending" &&
      (queryKey[0] === prefix + "expense" || queryKey[0] === prefix + "income"),
  }) > 0
  const skeleton = useDelayedFlag(loading, 240, 360)
  return (
    <>
      <AnalyticsToolHeader title="资金流向" {...controls} />
      {skeleton ? <BentoSkeleton /> : loading ? <div className="min-h-[560px]" /> : (
        <BentoGrid>
          <CashFlowSankeyCard period={period} monthValue={monthValue} incomeRows={income.items} expenseRows={expense.items} />
        </BentoGrid>
      )}
    </>
  )
}

export function CalendarTool() {
  const controls = useAnalyticsPeriod()
  const { period, monthValue } = controls
  const trend = useAnalyticsTrend(period, monthValue)
  return (
    <>
      <AnalyticsToolHeader title="收支日历" {...controls} />
      <BentoGrid>
        <CalendarFlowCard period={period} monthValue={monthValue} rows={trend.data?.items ?? []}
          loading={trend.isPending && !trend.data}
          refreshing={trend.isPlaceholderData}
          failed={trend.isError && !trend.data} />
      </BentoGrid>
    </>
  )
}

export function NetWorthTool() {
  const controls = useAnalyticsPeriod()
  return (
    <>
      <AnalyticsToolHeader title="净值走势" {...controls} />
      <BentoGrid>
        <NetWorthHistoryCard period={controls.period} monthValue={controls.monthValue} span={12} />
      </BentoGrid>
    </>
  )
}

export function TagStatsTool() {
  const controls = useAnalyticsPeriod()
  return (
    <>
      <AnalyticsToolHeader title="标签统计" {...controls} />
      <BentoGrid>
        <TagAnalyticsCard period={controls.period} monthValue={controls.monthValue} span={12} />
      </BentoGrid>
    </>
  )
}
