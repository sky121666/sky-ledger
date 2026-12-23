import { formatDeltaPercent, useApp } from "@/core"
import type { AnalyticsOverview } from "@/types/api"
import { BentoCard, MoneyText } from "@/components/bento"
import { Badge } from "@/components/ui"
import type { AnalyticsPeriod } from "./api"

const caption = "text-xs tabular-nums text-[var(--muted)]"

function deltaTone(delta: string, income: boolean) {
  const change = Number.parseFloat(delta)
  if (change === 0) return "neutral"
  if (income) return change > 0 ? "accent" : "danger"
  return change < 0 ? "accent" : "warn"
}

export function AnalyticsSummaryRow({ overview, period }: {
  overview?: AnalyticsOverview
  period: AnalyticsPeriod
}) {
  const hidden = useApp().prefs.hide_amounts
  const compareLabel = period === "year" ? "同比" : "环比"
  const savings = (overview?.savings_rate_bps ?? 0) / 100
  const metrics = [
    { title: "总收入", value: overview?.income_cents, previous: overview?.prev_income_cents ?? 0 },
    { title: "总支出", value: overview?.expense_cents, previous: overview?.prev_expense_cents ?? 0 },
  ]

  return (
    <>
      <BentoCard span={4} title="本期结余"
        action={<span className={caption}>{overview?.tx_count ?? 0} 笔</span>}>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <MoneyText value={overview?.balance_cents} big />
          <Badge tone={savings >= 0 ? "accent" : "danger"}>
            储蓄率 {hidden ? "••••" : `${savings.toFixed(1)}%`}
          </Badge>
        </div>
      </BentoCard>
      {metrics.map(({ title, value, previous }) => {
        const current = value ?? 0
        const delta = formatDeltaPercent(current, previous)
        return (
          <BentoCard key={title} span={4} title={title}
            action={title === "总支出" && (overview?.balance_cents ?? 0) < 0 && <Badge tone="warn">入不敷出</Badge>}>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <MoneyText value={value} big />
              {delta && <Badge tone={deltaTone(delta, title === "总收入")}>{compareLabel} {hidden ? "••••" : delta}</Badge>}
            </div>
          </BentoCard>
        )
      })}
    </>
  )
}
