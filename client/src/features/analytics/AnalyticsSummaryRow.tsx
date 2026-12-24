import { useIsMobile } from "@/lib/useScrollFold"
import { formatDeltaPercent, useApp } from "@/core"
import { BentoCard, MoneyText } from "@/components/bento"
import { Badge, Button } from "@/components/ui"
import type { AnalyticsOverviewResponse, AnalyticsPeriod } from "./api"

const caption = "text-xs tabular-nums text-[var(--muted)]"

function deltaTone(delta: string, income: boolean) {
  const change = Number.parseFloat(delta)
  if (income) return change > 0 ? "accent" : "danger"
  return change < 0 ? "accent" : "warn"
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
    const delta = formatDeltaPercent(value ?? 0, previous)
    const comparison = delta && (Number.parseFloat(delta) === 0
      ? <span className={caption}>{compareLabel} {hidden ? "••••" : delta}</span>
      : <Badge tone={deltaTone(delta, title === "总收入")}>{compareLabel} {hidden ? "••••" : delta}</Badge>)
    return isMobile ? (
      <div key={title} className="flex min-w-0 flex-col items-start gap-1">
        <span className={caption}>{title}</span>
        <MoneyText value={value} className="text-[16px] font-semibold" />
        {comparison}
      </div>
    ) : (
      <BentoCard key={title} className="md:col-span-6 lg:col-span-4" title={title} action={title === "总支出" && warning}>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <MoneyText value={value} big />
          {comparison}
        </div>
      </BentoCard>
    )
  })

  return (
    <>
      <BentoCard className="md:col-span-12 lg:col-span-4" title="本期结余"
        action={<span className={caption}>{overview?.tx_count ?? 0} 笔</span>}>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <MoneyText value={overview?.balance_cents} big />
          <Badge tone={savings >= 0 ? "accent" : "danger"}>
            储蓄率 {hidden ? "••••" : `${savings.toFixed(1)}%`}
          </Badge>
          {isMobile && warning}
        </div>
        {isMobile && <div className="mt-3 grid grid-cols-2 gap-3 border-t border-[var(--edge)] pt-3">{detail}</div>}
      </BentoCard>
      {!isMobile && detail}
    </>
  )
}
