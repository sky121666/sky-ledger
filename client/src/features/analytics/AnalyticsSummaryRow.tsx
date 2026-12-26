import { useIsMobile } from "@/lib/useScrollFold"
import { formatDeltaPercent, useApp } from "@/core"
import { BentoCard, MoneyText } from "@/components/bento"
import { Badge, Button } from "@/components/ui"
import type { AnalyticsOverviewResponse, AnalyticsPeriod } from "./api"

const caption = "text-xs tabular-nums text-[var(--muted)]"

function deltaClass(delta: string, income: boolean) {
  const change = Number.parseFloat(delta)
  if (change === 0) return "text-[var(--muted)]"
  if (income) return change < 0 ? "text-[var(--danger)]" : "text-[var(--muted)]"
  return change > 0 ? "text-[var(--danger)]" : "text-[var(--muted)]"
}

export function AnalyticsSummaryRow({ overview, period, isError, onRetry }: {
  isError?: boolean
  onRetry?: () => void
  overview?: AnalyticsOverviewResponse
  period: AnalyticsPeriod
  start?: string; end?: string
}) {
  const isMobile = useIsMobile()
  const hidden = useApp().prefs.hide_amounts
  if (!overview && isError) return (
    <BentoCard span={12} title="统计概览暂不可用">
      <Button variant="secondary" size="sm" onClick={onRetry}>重试</Button>
    </BentoCard>
  )
  const compareLabel = period === "custom" ? "较上期" : period === "year" ? "同比" : "环比"
  const savings = (overview?.savings_rate_bps ?? 0) / 100
  const metrics = [
    { title: "总收入", value: overview?.income_cents, previous: overview?.prev_income_cents ?? 0 },
    { title: "总支出", value: overview?.expense_cents, previous: overview?.prev_expense_cents ?? 0 },
  ]

  const warning = (overview?.balance_cents ?? 0) < 0 && <Badge tone="warn">入不敷出</Badge>
  const detail = metrics.map(({ title, value, previous }) => {
    const isExpense = title === "总支出"
    const posIncome = !isExpense && (value ?? 0) > 0
    const negExpense = isExpense && (value ?? 0) > 0
    const displayValue = negExpense ? -(value!) : value
    const colorClass = negExpense
      ? "text-[var(--danger)]"
      : posIncome
        ? "text-[var(--income)]"
        : "text-[var(--ink)]"
    const delta = formatDeltaPercent(value ?? 0, previous)
    const comparison = delta && (
      <span className={`text-xs tabular-nums ${deltaClass(delta, title === "总收入")}`}>
        {compareLabel} {hidden ? "••••" : delta}
      </span>
    )
    return isMobile ? (
      <div key={title} className="flex min-w-0 flex-col items-start gap-1">
        <span className={caption}>{title}</span>
        <MoneyText value={displayValue} signed={posIncome} className={`text-[16px] font-semibold ${colorClass}`} />
        {comparison}
      </div>
    ) : (
      <BentoCard key={title} span="auto" title={title} action={isExpense && warning}>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <MoneyText value={displayValue} signed={posIncome} big className={colorClass} />
          {comparison}
        </div>
      </BentoCard>
    )
  })

  const balanceCard = (
    <BentoCard span={isMobile ? 12 : "auto"} title="本期结余"
      action={<span className={caption}>{overview?.tx_count ?? 0} 笔</span>}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <MoneyText value={overview?.balance_cents} big className={(overview?.balance_cents ?? 0) < 0 ? "text-[var(--danger)]" : undefined} />
        <span className={caption}>
          储蓄率{" "}
          <span className={savings < 0 ? "font-semibold text-[var(--danger)]" : "font-semibold text-[var(--ink)]"}>
            {hidden ? "••••" : `${savings.toFixed(1)}%`}
          </span>
        </span>
        {isMobile && warning}
      </div>
      {isMobile && <div className="mt-3 grid grid-cols-2 gap-3 border-t border-[var(--edge)] pt-3">{detail}</div>}
    </BentoCard>
  )

  if (isMobile) return balanceCard

  return (
    <div className="col-span-12 grid grid-cols-1 gap-4 md:grid-cols-3">
      {balanceCard}
      {detail}
    </div>
  )
}
