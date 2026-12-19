import { Link } from "react-router-dom"
import {
  BudgetTrack,
  CleanRow,
  EntityIcon,
  MetricHero,
  MoneyText,
  RankList,
  SmoothAreaChart,
} from "@/components/bento"
import { Badge } from "@/components/ui"
import type { WidgetsBundle } from "@/types/api"

export function MonthlyFlowCard({ data }: { data: WidgetsBundle }) {
  const rate =
    typeof data.savings_rate_bps === "number"
      ? `${(data.savings_rate_bps / 100).toFixed(1)}%`
      : null
  return (
    <div className="flex flex-1 flex-col justify-between gap-4">
      <MetricHero
        value={data.month_balance_cents}
        badge={rate ? <Badge tone="accent">结余率 {rate}</Badge> : undefined}
        meta={
          <div className="flex w-full flex-wrap gap-2">
            <div className="flex flex-1 min-w-[120px] items-center justify-between gap-2 rounded-[12px] bg-[var(--slot)] px-3 py-2">
              <span className="text-[12px] font-medium text-[var(--muted)]">收入</span>
              <MoneyText value={data.month_income_cents} className="text-[13.5px] text-[var(--accent-ink)]" />
            </div>
            <div className="flex flex-1 min-w-[120px] items-center justify-between gap-2 rounded-[12px] bg-[var(--slot)] px-3 py-2">
              <span className="text-[12px] font-medium text-[var(--muted)]">支出</span>
              <MoneyText value={data.month_expense_cents} className="text-[13.5px] text-[var(--ink)]" />
            </div>
          </div>
        }
      />
      <SmoothAreaChart rows={data.sparkline_7d} field="expense_cents" height={128} />
    </div>
  )
}

export function BudgetCard({ data }: { data: WidgetsBundle }) {
  const budget = data.budget
  if (!budget) return null
  return (
    <div className="flex flex-1 flex-col justify-between gap-4">
      <BudgetTrack data={budget} progress={budget.month_progress_percent} />
      {budget.status === "unset" ? (
        <Link
          to="/budgets"
          className="inline-flex h-10 items-center justify-center rounded-[12px] bg-[var(--slot)] px-3 text-[13px] font-medium text-[var(--ink)] no-underline transition-colors hover:bg-[var(--slot-hover)]"
        >
          设置月度预算
        </Link>
      ) : (
        <div className="flex items-center justify-between gap-2 rounded-[12px] bg-[var(--slot)] px-3.5 py-2.5 text-[12.5px]">
          <span className="flex items-center gap-1.5 text-[var(--muted)]">
            <span>每日可用</span>
            <MoneyText value={budget.daily_available_cents} className="text-[13.5px] text-[var(--ink)]" />
          </span>
          <span className="font-medium tabular-nums text-[var(--muted)]">
            剩 {budget.days_remaining} 天
          </span>
        </div>
      )}
    </div>
  )
}

export function SpendingCard({ data }: { data: WidgetsBundle }) {
  return <RankList rows={data.top_categories} limit={4} />
}

export function RecentCard({ data }: { data: WidgetsBundle }) {
  const rows = data.recent_transactions || []
  if (!rows.length) {
    return <p className="py-8 text-center text-[13px] text-[var(--muted)]">暂无交易</p>
  }
  return (
    <div className="flex flex-col">
      {rows.map((t, idx) => {
        const isTransfer = t.type === "transfer"
        const isIncome = t.type === "income"
        const displayAmount = isTransfer ? t.amount_cents : isIncome ? t.amount_cents : -(t.amount_cents ?? 0)
        const title = t.remark || t.category_name || (isTransfer ? `${t.account_name} → ${t.to_account_name}` : "未命名")
        const sub = [t.occurred_on, t.account_name].filter(Boolean).join(" · ")
        return (
          <CleanRow
            key={t.id ?? idx}
            icon={<EntityIcon name={t.category_icon || (isTransfer ? "transfer" : "tag")} size="sm" />}
            title={title}
            sub={sub}
          >
            <MoneyText
              value={displayAmount}
              signed={!isTransfer}
              className={isIncome ? "text-[14px] text-[var(--accent-ink)]" : "text-[14px] text-[var(--ink)]"}
            />
          </CleanRow>
        )
      })}
    </div>
  )
}
