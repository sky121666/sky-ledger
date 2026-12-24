import { useState } from "react"
import { Link, useNavigate } from "react-router-dom"
import {
  budgetStatusMeta,
  EntityIcon,
  MoneyText,
  SmoothAreaChart,
} from "@/components/bento"
import { categoryTint, monoOpacity } from "@/components/bento/chartPalette"
import { BarList, formatBlockMoney, LedgerItemRow } from "@/components/blocks"
import { Badge } from "@/components/ui"
import { monthISO, useApp } from "@/core"
import { RecentTransactionDetail } from "@/features/transactions"
import type { Transaction, TrendPoint, WidgetsBundle } from "@/types/api"

export function MonthlyFlowCard({ data }: { data: WidgetsBundle }) {
  const [hovered, setHovered] = useState<TrendPoint | null>(null)
  const rows = data.sparkline_7d ?? []
  const average = (field: "income_cents" | "expense_cents") =>
    rows.length ? Math.round(rows.reduce((sum, row) => sum + row[field], 0) / rows.length) : null
  const avgIncome = average("income_cents")
  const monthQs = encodeURIComponent(data.month)

  return (
    <div className="flex flex-1 flex-col justify-between gap-3">
      <div className="flex items-end justify-between gap-3 border-b border-[var(--edge)] pb-3 text-xs text-[var(--muted)]">
        <Link to={`/ledger?month=${monthQs}&type=expense`} className="min-w-0 no-underline hover:underline">
          {hovered ? `${hovered.date || hovered.label} 当日支出` : "近 7 天日均支出"}
          <MoneyText value={hovered ? hovered.expense_cents : average("expense_cents")}
            className="mt-1 block text-2xl leading-7 wrap-anywhere text-[var(--ink)]" />
        </Link>
        {(avgIncome ?? 0) > 0 && (
          <Link to={`/ledger?month=${monthQs}&type=income`} className="min-w-0 text-right no-underline hover:underline">
            近 7 天日均收入
            <MoneyText value={avgIncome} className="mt-1 block text-base wrap-anywhere text-[var(--income)]" />
          </Link>
        )}
      </div>
      <SmoothAreaChart rows={rows} field="expense_cents" height={124} color="var(--chart-expense)" onHoverPoint={setHovered} />
    </div>
  )
}

export function BudgetCard({ data, switching }: { data: WidgetsBundle; switching: boolean }) {
  const budget = data.budget
  if (!budget || budget.status === "unset") {
    return (
      <div className="flex flex-1 flex-col justify-between gap-3">
        <p className="py-2 text-[13.5px] text-[var(--muted)]">尚未设置</p>
        <Link
          to={`/budgets?month=${encodeURIComponent(data.month)}`}
          className="inline-flex h-10 items-center justify-center rounded-[var(--radius-chip)] bg-[var(--slot)] px-3 text-[13px] font-medium text-[var(--ink)] no-underline motion-safe:transition-colors hover:bg-[var(--slot-hover)]"
        >
          设置月度预算
        </Link>
      </div>
    )
  }
  const limit = budget.limit_cents ?? budget.monthly_limit_cents ?? 0
  const meta = budgetStatusMeta[budget.status] ?? budgetStatusMeta.unset
  const over = budget.remaining_cents < 0
  const current = data.month === monthISO()
  const fill = budget.status === "over" ? "bg-[var(--danger)]" : budget.status === "near" ? "bg-[var(--warn)]" : "bg-[var(--accent)]"
  return (
    <div className="flex flex-1 flex-col justify-between gap-3 text-xs tabular-nums text-[var(--muted)]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <span>{switching && `${data.month} · `}{over ? "已超支" : "剩余可用"}</span>
          <MoneyText value={Math.abs(budget.remaining_cents)} big
            className={`mt-1 wrap-anywhere ${over ? "text-[var(--danger)]" : "text-[var(--ink)]"}`} />
        </div>
        {!over && budget.status === "near" && <Badge tone={meta.tone}>{meta.label}</Badge>}
      </div>
      <div>
        <div className="mb-2 flex justify-between">
          <span>已用 {budget.usage_percent}%</span>
          <span>月进度 {budget.month_progress_percent}%</span>
        </div>
        <div className="relative h-2.5 rounded-[var(--radius-chip)] bg-[var(--slot)]">
          <div className={`h-full rounded-[var(--radius-chip)] motion-safe:transition-[width] duration-300 ease-[var(--ease-out-strong)] ${fill}`}
            style={{ width: `${Math.min(100, Math.max(0, budget.usage_percent))}%` }} />
          <span className="absolute -top-1 h-[18px] w-0.5 rounded-[var(--radius-chip)] bg-[var(--ink)]"
            style={{ left: `clamp(0px, ${budget.month_progress_percent}%, calc(100% - 2px))` }} />
        </div>
      </div>
      <div className="flex flex-wrap justify-between gap-2 border-t border-[var(--edge)] pt-3 wrap-anywhere">
        <span>总预算 <MoneyText value={limit} className="text-[var(--ink)]" /></span>
        {current && !over
          ? <span>日均可用 <MoneyText value={budget.daily_available_cents} className="text-[var(--ink)]" /></span>
          : <span>已花 <MoneyText value={budget.spent_cents} className="text-[var(--ink)]" /></span>}
      </div>
    </div>
  )
}

export function SpendingCard({ data, mode }: { data: WidgetsBundle; mode: "amount" | "percent" }) {
  const nav = useNavigate()
  const { prefs } = useApp()
  const items = (data.top_categories ?? []).slice(0, 5).map((row, index) => ({
    id: String(row.category_id ?? ""),
    label: row.name,
    icon: <EntityIcon name={row.icon} size="sm" />,
    valueCents: row.amount_cents,
    sharePct: row.percent,
    color: prefs.accent === "mono"
      ? `color-mix(in srgb, var(--ink) ${monoOpacity(index) * 100}%, transparent)`
      : categoryTint(row),
  }))
  return (
    <BarList
      embedded
      mode={mode}
      items={items}
      emptyText="暂无分类数据"
      hidden={prefs.hide_amounts}
      onSelect={({ id }) => {
        const qs = new URLSearchParams({ month: data.month })
        if (id) qs.set("category_id", id)
        nav(`/ledger?${qs}`)
      }}
    />
  )
}

export function RecentCard({ data }: { data: WidgetsBundle }) {
  const { prefs } = useApp()
  const [selected, setSelected] = useState<Partial<Transaction>>()
  const rows = data.recent_transactions ?? []
  return (
    <div className="flex flex-col divide-y divide-[var(--edge)]">
      {!rows.length && <p className="py-8 text-center text-[13px] text-[var(--muted)]">暂无交易</p>}
      {rows.map((t, idx) => {
        const transfer = t.type === "transfer"
        const remark = t.remark?.includes(" · ") ? t.remark.split(" · ", 1)[0].trim() || t.remark : t.remark
        const title = remark || t.category_name || (transfer ? `${t.account_name || "转出账户"} → ${t.to_account_name || "转入账户"}` : "未命名")
        const date = t.occurred_on?.startsWith(data.month.slice(0, 4) + "-") ? t.occurred_on.slice(5) : t.occurred_on
        const subtitle = [date, transfer ? undefined : (t.category_name || t.account_name)].filter(Boolean).join(" · ")
        const icon = <EntityIcon name={t.category_icon || (transfer ? "transfer" : "tag")} size="sm" />
        // LedgerItemRow 强制显示收支符号，转账需保持中性且整行可点击。
        if (t.type === "transfer" || t.amount_cents == null) return (
          <button key={t.id ?? idx} type="button" onClick={() => setSelected(t)}
            className="flex min-w-0 items-center gap-2 rounded-[var(--radius-slot)] px-2 py-2.5 text-left text-sm text-[var(--ink)] cursor-pointer transition-[background-color,scale] duration-150 ease-[var(--ease-out-strong)] motion-safe:active:scale-[0.99] hover:bg-[var(--slot)] active:bg-[var(--slot)]">
            {icon}
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{title}</span>
              <span className="mt-1 block truncate text-xs text-[var(--muted)]">{subtitle}</span>
            </span>
            <span className="max-w-[52%] truncate font-medium tabular-nums">
              {formatBlockMoney(t.amount_cents, { hidden: prefs.hide_amounts })}
            </span>
          </button>
        )
        return (
          <LedgerItemRow
            key={t.id ?? idx}
            icon={icon}
            title={title}
            subtitle={subtitle}
            amountCents={t.amount_cents}
            type={t.refund_of_id ? "refund" : t.type}
            badges={t.refund_of_id ? [{ label: "退款" }] : t.refunded_cents ? [{ label: "已退" }] : undefined}
            hidden={prefs.hide_amounts}
            onClick={() => setSelected(t)}
          />
        )
      })}
      {selected && <RecentTransactionDetail month={data.month} preview={selected} close={() => setSelected(undefined)} />}
    </div>
  )
}
