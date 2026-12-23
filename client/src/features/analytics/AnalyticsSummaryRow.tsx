import { formatDeltaPercent } from "@/core"
import type { AnalyticsOverview } from "@/types/api"
import { BentoCard, MoneyText } from "@/components/bento"
import { Badge } from "@/components/ui"
import type { AnalyticsPeriod } from "./api"

const caption = "text-xs tabular-nums text-[var(--muted)]"

function MicroBar({ percent, muted = false }: { percent: number; muted?: boolean }) {
  return (
    <div aria-hidden className="h-1 overflow-hidden rounded-[var(--radius-chip)] bg-[var(--slot)]">
      <div className="h-full rounded-[var(--radius-chip)] bg-[var(--accent)]"
        style={{ width: `${Math.min(100, Math.max(0, percent))}%`, opacity: muted ? 0.35 : 1 }} />
    </div>
  )
}

export function AnalyticsSummaryRow({ overview, period }: {
  overview?: AnalyticsOverview
  period: AnalyticsPeriod
}) {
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
          <span className={caption}>储蓄率 {savings.toFixed(1)}%</span>
        </div>
        <div className="mt-3"><MicroBar percent={savings} /></div>
      </BentoCard>
      {metrics.map(({ title, value, previous }) => {
        const current = value ?? 0
        const max = Math.max(1, current, previous)
        const delta = formatDeltaPercent(current, previous)
        return (
          <BentoCard key={title} span={4} title={title}
            action={title === "总支出" && (overview?.balance_cents ?? 0) < 0 && <Badge tone="warn">入不敷出</Badge>}>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <MoneyText value={value} big />
              {delta && <span className={caption}>{compareLabel} {delta}</span>}
            </div>
            <div className="mt-3 space-y-1" title="上条为本期，下条为上期">
              <MicroBar percent={100 * current / max} />
              <MicroBar percent={100 * previous / max} muted />
            </div>
          </BentoCard>
        )
      })}
    </>
  )
}
