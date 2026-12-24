import { useIsFetching } from "@tanstack/react-query"
import { BentoGrid, BentoSkeleton } from "@/components/bento"
import { useDelayedFlag } from "@/components/ui"
import { buildAnalyticsQuery, useAnalyticsCategories, useAnalyticsTrend, type AnalyticsPeriod } from "./api"
import { CashFlowSankeyCard } from "./CashFlowSankeyCard"
import { CalendarFlowCard } from "./CalendarFlowCard"
import { NetWorthHistoryCard } from "./NetWorthHistoryCard"
import { TagAnalyticsCard } from "./TagAnalyticsCard"

type PeriodProps = { period: AnalyticsPeriod; monthValue: string }

function FlowPanel({ period, monthValue }: PeriodProps) {
  const expense = useAnalyticsCategories(period, monthValue, "expense")
  const income = useAnalyticsCategories(period, monthValue, "income")
  const prefix = `analytics/categories${buildAnalyticsQuery(period, monthValue)}&type=`
  const loading = useIsFetching({
    predicate: ({ queryKey, state }) => state.status === "pending" && queryKey.length === 1 &&
      (queryKey[0] === prefix + "expense" || queryKey[0] === prefix + "income"),
  }) > 0
  const skeleton = useDelayedFlag(loading, 240, 360)
  if (skeleton) return <div className="col-span-12"><BentoSkeleton /></div>
  if (loading) return <div className="col-span-12 min-h-[560px]" />
  return <CashFlowSankeyCard period={period} monthValue={monthValue} incomeRows={income.items} expenseRows={expense.items} />
}

function CalendarPanel({ period, monthValue }: PeriodProps) {
  const trend = useAnalyticsTrend(period, monthValue)
  return (
    <CalendarFlowCard period={period} monthValue={monthValue} rows={trend.data?.items ?? []}
      loading={trend.isPending && !trend.data}
      refreshing={trend.isPlaceholderData}
      failed={trend.isError && !trend.data} />
  )
}

export function AnalyticsSubView({ view, period, monthValue }: PeriodProps & {
  view: "flow" | "calendar" | "networth" | "tags"
}) {
  return (
    <BentoGrid>
      {view === "flow" && <FlowPanel period={period} monthValue={monthValue} />}
      {view === "calendar" && <CalendarPanel period={period} monthValue={monthValue} />}
      {view === "networth" && <NetWorthHistoryCard period={period} monthValue={monthValue} span={12} />}
      {view === "tags" && <TagAnalyticsCard period={period} monthValue={monthValue} span={12} />}
    </BentoGrid>
  )
}
