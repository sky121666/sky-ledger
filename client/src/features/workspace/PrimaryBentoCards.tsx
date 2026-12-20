import { useState } from "react"
import { Link, useNavigate } from "react-router-dom"
import {
  budgetStatusMeta,
  CleanRow,
  EntityIcon,
  MetricHero,
  MoneyText,
  RankList,
  RingGauge,
  SmoothAreaChart,
  StatTile,
} from "@/components/bento"
import { Badge } from "@/components/ui"
import type { TrendPoint, WidgetsBundle } from "@/types/api"

export function MonthlyFlowCard({ data }: { data: WidgetsBundle }) {
  const [hovered, setHovered] = useState<TrendPoint | null>(null)
  const monthQs = encodeURIComponent(data.month)

  return (
    <div className="flex flex-1 flex-col justify-between gap-4">
      <MetricHero
        value={data.month_balance_cents}
        meta={
          <div className="grid w-full grid-cols-2 gap-2.5">
            <Link
              to={`/ledger?month=${monthQs}&type=income`}
              className="flex flex-col gap-0.5 rounded-[14px] bg-[var(--slot)]/85 px-3.5 py-2.5 no-underline transition-colors hover:bg-[var(--slot-hover)]"
            >
              <span className="text-[11.5px] font-medium text-[var(--muted)]">收入</span>
              <MoneyText value={data.month_income_cents} className="text-[17px] font-bold tracking-[-0.02em] text-[var(--income)]" />
            </Link>
            <Link
              to={`/ledger?month=${monthQs}&type=expense`}
              className="flex flex-col gap-0.5 rounded-[14px] bg-[var(--slot)]/85 px-3.5 py-2.5 no-underline transition-colors hover:bg-[var(--slot-hover)]"
            >
              <span className="text-[11.5px] font-medium text-[var(--muted)]">支出</span>
              <MoneyText value={data.month_expense_cents} className="text-[17px] font-bold tracking-[-0.02em] text-[var(--ink)]" />
            </Link>
          </div>
        }
      />

      <div>
        <div className="mb-1 flex items-center justify-between gap-2 px-1 text-[12px] text-[var(--muted)]">
          <span className="tabular-nums">
            {hovered ? `${hovered.date || hovered.label} 支出` : "近 7 日支出"}
          </span>
          {hovered ? (
            <MoneyText value={hovered.expense_cents} className="font-semibold text-[var(--chart-expense)]" />
          ) : (
            <span className="tabular-nums">
              今日 <MoneyText value={data.today_expense_cents} className="font-semibold text-[var(--ink-secondary)]" />
            </span>
          )}
        </div>
        <SmoothAreaChart rows={data.sparkline_7d} field="expense_cents" height={124} color="var(--chart-expense)" onHoverPoint={setHovered} />
      </div>
    </div>
  )
}

export function BudgetCard({ data }: { data: WidgetsBundle }) {
  const budget = data.budget
  if (!budget) return null
  const limit = budget.limit_cents ?? budget.monthly_limit_cents ?? 0
  if (budget.status === "unset") {
    return (
      <div className="flex flex-1 flex-col justify-between gap-5">
        <p className="py-2 text-[13.5px] text-[var(--muted)]">未设预算</p>
        <Link
          to={`/budgets?month=${encodeURIComponent(data.month)}`}
          className="inline-flex h-10 items-center justify-center rounded-[12px] bg-[var(--slot)] px-3 text-[13px] font-medium text-[var(--ink)] no-underline transition-colors hover:bg-[var(--slot-hover)]"
        >
          设置月度预算
        </Link>
      </div>
    )
  }
  const meta = budgetStatusMeta[budget.status] ?? budgetStatusMeta.unset
  const over = budget.remaining_cents < 0
  const tone = budget.status === "over" ? "danger" : budget.status === "near" ? "warn" : "accent"
  return (
    <div className="flex flex-1 flex-col justify-between gap-4">
      <div className="flex items-center gap-4">
        <RingGauge
          size={92}
          strokeWidth={8.5}
          percent={budget.usage_percent}
          pacePercent={budget.month_progress_percent}
          tone={tone}
          label={`${budget.usage_percent}%`}
          sub="已用"
        />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[12px] font-medium text-[var(--muted)]">{over ? "已超支" : "剩余可用"}</span>
            <Badge tone={meta.tone}>{meta.label}</Badge>
          </div>
          <MoneyText value={Math.abs(budget.remaining_cents)} big className={over ? "mt-1 text-[var(--danger)]" : "mt-1"} />
        </div>
      </div>
      <div className="grid grid-cols-3 gap-2 max-sm:grid-cols-1">
        <StatTile label="已花" value={<MoneyText value={budget.spent_cents} />} />
        <StatTile label="总预算" value={<MoneyText value={limit} />} />
        <StatTile label="日均可用" value={<MoneyText value={budget.daily_available_cents} />} hint={`剩 ${budget.days_remaining} 天`} />
      </div>
    </div>
  )
}

export function SpendingCard({ data }: { data: WidgetsBundle }) {
  const nav = useNavigate()
  return (
    <RankList
      rows={data.top_categories}
      limit={5}
      onSelectRow={(r) => {
        const qs = new URLSearchParams({ month: data.month, type: "expense" })
        if (r.category_id) qs.set("category_id", String(r.category_id))
        nav(`/ledger?${qs.toString()}`)
      }}
    />
  )
}

export function RecentCard({ data }: { data: WidgetsBundle }) {
  const nav = useNavigate()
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
        const title = t.remark || t.category_name || (isTransfer ? `${t.account_name} → ${t.to_account_name || "转入账户"}` : "未命名")
        const sub = [t.occurred_on, t.account_name].filter(Boolean).join(" · ")
        return (
          <CleanRow
            key={t.id ?? idx}
            icon={<EntityIcon name={t.category_icon || (isTransfer ? "transfer" : "tag")} size="sm" />}
            title={title}
            sub={sub}
            onClick={() => nav(`/ledger?month=${encodeURIComponent(data.month)}`)}
          >
            <MoneyText
              value={displayAmount}
              signed={!isTransfer}
              className={isIncome ? "text-[14px] text-[var(--income)]" : "text-[14px] text-[var(--ink)]"}
            />
          </CleanRow>
        )
      })}
    </div>
  )
}
