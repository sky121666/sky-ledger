import { formatDeltaPercent } from "@/core"
import type { AnalyticsOverview } from "@/types/api"
import { BentoCard, MoneyText } from "@/components/bento"
import { Badge } from "@/components/ui"
import type { AnalyticsPeriod } from "./api"

function deltaTone(
  current: number,
  previous: number,
  positiveIsGood: boolean,
): "neutral" | "accent" | "warn" {
  if (current === previous) return "neutral"
  const increased = current > previous
  return increased === positiveIsGood ? "accent" : "warn"
}

export function AnalyticsSummaryRow({
  overview,
  period,
}: {
  overview?: AnalyticsOverview
  period: AnalyticsPeriod
}) {
  const compareLabel = period === "year" ? "同比" : "环比"
  const balance = overview?.balance_cents ?? 0
  const income = overview?.income_cents ?? 0
  const expense = overview?.expense_cents ?? 0
  const prevIncome = overview?.prev_income_cents ?? 0
  const prevExpense = overview?.prev_expense_cents ?? 0
  const savingsPct = ((overview?.savings_rate_bps ?? 0) / 100).toFixed(1)
  const incomeDelta = formatDeltaPercent(income, prevIncome)
  const expenseDelta = formatDeltaPercent(expense, prevExpense)

  return (
    <>
      <BentoCard
        span={4}
        title="本期结余"
        action={<Badge tone="neutral">{overview?.tx_count ?? 0} 笔</Badge>}
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <MoneyText value={overview?.balance_cents} big />
          <Badge tone={balance > 0 ? "accent" : balance < 0 ? "warn" : "neutral"}>
            储蓄率 {savingsPct}%
          </Badge>
        </div>
      </BentoCard>

      <BentoCard span={4} title="总收入">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <MoneyText value={overview?.income_cents} big />
          {incomeDelta ? (
            <Badge tone={deltaTone(income, prevIncome, true)}>
              {compareLabel} {incomeDelta}
            </Badge>
          ) : (
            <Badge tone="neutral">{compareLabel} —</Badge>
          )}
        </div>
      </BentoCard>

      <BentoCard span={4} title="总支出">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <MoneyText value={overview?.expense_cents} big />
          {expenseDelta ? (
            <Badge tone={deltaTone(expense, prevExpense, false)}>
              {compareLabel} {expenseDelta}
            </Badge>
          ) : (
            <Badge tone="neutral">{compareLabel} —</Badge>
          )}
        </div>
      </BentoCard>
    </>
  )
}
