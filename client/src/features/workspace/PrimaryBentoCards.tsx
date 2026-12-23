import { useState } from "react"
import { Link, useNavigate } from "react-router-dom"
import {
  budgetStatusMeta,
  CleanRow,
  EntityIcon,
  MoneyText,
  RankList,
  SmoothAreaChart,
} from "@/components/bento"
import { Badge } from "@/components/ui"
import { monthISO } from "@/core"
import { RecentTransactionDetail } from "@/features/transactions"
import type { Transaction, TrendPoint, WidgetsBundle } from "@/types/api"

export function MonthlyFlowCard({ data }: { data: WidgetsBundle }) {
  const [hovered, setHovered] = useState<TrendPoint | null>(null)
  const monthQs = encodeURIComponent(data.month)

  return (
    <div className="flex flex-1 flex-col justify-between gap-4">
      <div className="flex flex-wrap gap-x-6 gap-y-2">
        {(["income", "expense"] as const).map(type => (
          <Link
            key={type}
            to={`/ledger?month=${monthQs}&type=${type}`}
            className="flex min-w-0 flex-wrap items-baseline gap-2 text-xs text-[var(--muted)] no-underline hover:underline"
          >
            {type === "income" ? "收入" : "支出"}
            <MoneyText value={type === "income" ? data.month_income_cents : data.month_expense_cents} className="text-lg wrap-anywhere text-[var(--ink)]" />
          </Link>
        ))}
      </div>
      <div>
        <div className="mb-1 flex items-center justify-between gap-2 px-1 text-[12px] text-[var(--muted)]">
          <span className="tabular-nums">
            {hovered ? `${hovered.date || hovered.label} 支出` : "近 7 日支出"}
          </span>
          {hovered && (
            <MoneyText value={hovered.expense_cents} className="font-semibold text-[var(--chart-expense)]" />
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
          className="inline-flex h-10 items-center justify-center rounded-[var(--radius-chip)] bg-[var(--slot)] px-3 text-[13px] font-medium text-[var(--ink)] no-underline transition-colors hover:bg-[var(--slot-hover)]"
        >
          设置月度预算
        </Link>
      </div>
    )
  }
  const meta = budgetStatusMeta[budget.status] ?? budgetStatusMeta.unset
  const over = budget.remaining_cents < 0
  const current = data.month === monthISO()
  const fill = budget.status === "over" ? "bg-[var(--danger)]" : budget.status === "near" ? "bg-[var(--warn)]" : "bg-[var(--accent)]"
  return (
    <div className="flex flex-1 flex-col justify-between gap-4 text-xs tabular-nums text-[var(--muted)]">
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span>{current ? "总预算" : over ? "已超支" : "剩余可用"}</span>
          {budget.status === "near" || budget.status === "over"
            ? <Badge tone={meta.tone}>{meta.label}</Badge>
            : <span>{meta.label}</span>}
        </div>
        <MoneyText value={current ? limit : Math.abs(budget.remaining_cents)} big
          className={`mt-1 wrap-anywhere ${over && !current ? "text-[var(--danger)]" : "text-[var(--ink)]"}`} />
      </div>
      <div>
        <div className="mb-2 flex justify-between">
          <span>已用 {budget.usage_percent}%</span>
          <span>月进度 {budget.month_progress_percent}%</span>
        </div>
        <div className="relative h-2.5 rounded-[var(--radius-chip)] bg-[var(--slot)]">
          <div className={`h-full rounded-[var(--radius-chip)] motion-safe:transition-[width] ${fill}`}
            style={{ width: `${Math.min(100, Math.max(0, budget.usage_percent))}%` }} />
          <span className="absolute -top-1 h-[18px] w-0.5 rounded-[var(--radius-chip)] bg-[var(--ink)]"
            style={{ left: `clamp(0px, ${budget.month_progress_percent}%, calc(100% - 2px))` }} />
        </div>
      </div>
      <div className="flex flex-wrap justify-between gap-2 wrap-anywhere">
        <span>已花 <MoneyText value={budget.spent_cents} className="text-[var(--ink)]" /></span>
        {current ? <span>剩余天数 {budget.days_remaining} 天</span> : <span>总预算 <MoneyText value={limit} /></span>}
        <span>日均可用 <MoneyText value={budget.daily_available_cents} className="text-[var(--ink)]" /></span>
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
        const qs = new URLSearchParams({ month: data.month })
        if (r.category_id) qs.set("category_id", String(r.category_id))
        nav(`/ledger?${qs.toString()}`)
      }}
    />
  )
}

export function RecentCard({ data }: { data: WidgetsBundle }) {
  const [selected, setSelected] = useState<Partial<Transaction>>()
  const rows = data.recent_transactions || []
  return (
    <div className="flex flex-col">
      {!rows.length && <p className="py-8 text-center text-[13px] text-[var(--muted)]">暂无交易</p>}
      {rows.map((t, idx) => {
        const isTransfer = t.type === "transfer"
        const isIncome = t.type === "income"
        const displayAmount = t.type === "expense" && t.amount_cents != null ? -t.amount_cents : t.amount_cents
        const title = t.remark || t.category_name || (isTransfer ? `${t.account_name || "转出账户"} → ${t.to_account_name || "转入账户"}` : "未命名")
        const sub = [t.occurred_on, t.account_name].filter(Boolean).join(" · ")
        return (
          <CleanRow
            key={t.id ?? idx}
            icon={<EntityIcon name={t.category_icon || (isTransfer ? "transfer" : "tag")} size="sm" />}
            title={title}
            sub={sub}
            onClick={() => setSelected(t)}
          >
            <MoneyText
              value={displayAmount}
              signed={!isTransfer}
              className={isIncome ? "text-[14px] text-[var(--income)]" : "text-[14px] text-[var(--ink)]"}
            />
          </CleanRow>
        )
      })}
      {selected && <RecentTransactionDetail month={data.month} preview={selected} close={() => setSelected(undefined)} />}
    </div>
  )
}
