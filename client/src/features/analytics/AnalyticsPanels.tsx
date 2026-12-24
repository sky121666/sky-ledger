import { BentoCard, BentoGrid, BentoSkeleton } from "@/components/bento"
import { Button, EmptyState, useDelayedFlag } from "@/components/ui"
import { useAnalyticsCategoriesQuery, useAnalyticsTrend, type AnalyticsPeriod } from "./api"
import { CashFlowSankeyCard } from "./CashFlowSankeyCard"
import { CalendarFlowCard } from "./CalendarFlowCard"
import { NetWorthHistoryCard } from "./NetWorthHistoryCard"
import { TagAnalyticsCard } from "./TagAnalyticsCard"

type PeriodProps = { period: AnalyticsPeriod; monthValue: string; start?: string; end?: string }

function FlowPanel(props: PeriodProps) {
  const { period, monthValue, start, end } = props
  const expense = useAnalyticsCategoriesQuery(period, monthValue, "expense", start, end)
  const income = useAnalyticsCategoriesQuery(period, monthValue, "income", start, end)
  const loading = expense.isLoading || income.isLoading
  const skeleton = useDelayedFlag(loading, 240, 360)
  if ([expense, income].some(q => q.isError || (!q.data && !q.isLoading))) {
    return (
      <BentoCard span={12} title="资金流向">
        <EmptyState kind="failed" size="card" title="资金流向暂不可用"
          action={<Button variant="secondary" size="sm" onClick={() => {
            void expense.refetch()
            void income.refetch()
          }}>重试</Button>} />
        <p className="text-center text-xs text-[var(--muted)]">当前网络或离线缓存不完整，联网后重试可查看完整流向</p>
      </BentoCard>
    )
  }
  if (skeleton) return <div className="col-span-12"><BentoSkeleton /></div>
  if (!income.data || !expense.data) return <div className="col-span-12 min-h-[560px]" />
  return <CashFlowSankeyCard {...props} incomeRows={income.data.items} expenseRows={expense.data.items} />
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

export function AnalyticsSubView({ view, onSwitchMonth, ...props }: PeriodProps & {
  view: "flow" | "calendar" | "networth" | "tags"
  onSwitchMonth?: () => void
}) {
  return (
    <BentoGrid>
      {view === "flow" && <FlowPanel {...props} />}
      {view === "calendar" && (props.period === "custom" ? (
        <BentoCard span={12} title="收支日历">
          <div className="flex flex-wrap items-center justify-center gap-3 py-6 text-sm">
            收支日历仅支持按月或按年查看
            <Button variant="secondary" size="sm" onClick={onSwitchMonth}>切回月度日历</Button>
          </div>
        </BentoCard>
      ) : <CalendarPanel {...props} />)}
      {view === "networth" && <NetWorthHistoryCard {...props} span={12} />}
      {view === "tags" && <TagAnalyticsCard {...props} span={12} />}
    </BentoGrid>
  )
}
