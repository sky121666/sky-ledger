import { useState } from "react"
import { Link, useNavigate } from "react-router-dom"
import {
  ArcGauge,
  EntityIcon,
  MoneyText,
  SmoothAreaChart,
} from "@/components/bento"
import { monoOpacity } from "@/components/bento/chartPalette"
import { BarList, formatBlockMoney, LedgerItemRow } from "@/components/blocks"
import { Badge, EmptyState, ThinScrollArea } from "@/components/ui"
import { monthISO, useApp } from "@/core"
import { RecentTransactionDetail } from "@/features/transactions"
import type { Transaction, TrendPoint, WidgetsBundle } from "@/types/api"

export function MonthlyFlowCard({ data }: { data: WidgetsBundle }) {
  const [hovered, setHovered] = useState<TrendPoint | null>(null)
  const [metric, setMetric] = useState<"expense" | "income">("expense")
  const rows = data.sparkline_7d ?? []
  const average = (field: "income_cents" | "expense_cents") =>
    rows.length ? Math.round(rows.reduce((sum, row) => sum + row[field], 0) / rows.length) : null
  const avgExpense = average("expense_cents")
  const avgIncome = average("income_cents")
  const hasIncome = (avgIncome ?? 0) > 0
  const active = hasIncome ? metric : "expense"
  const expValue = hovered ? hovered.expense_cents : avgExpense
  const incValue = hovered ? hovered.income_cents : avgIncome
  const dayLabel = hovered ? (hovered.date || hovered.label) : ""

  return (
    <div className="flex flex-1 flex-col gap-3">
      <div className="flex items-end justify-between gap-3 border-b border-[var(--edge)] text-xs text-[var(--muted)]">
        <button type="button" aria-pressed={active === "expense"} onClick={() => setMetric("expense")}
          className={`min-w-0 cursor-pointer border-b-2 pb-3 text-left transition-opacity ${active === "expense" ? "border-[var(--danger)] opacity-100" : "border-transparent opacity-60 hover:opacity-90"}`}>
          <span>{hovered ? `${dayLabel} 当日支出` : "近 7 天日均支出"}</span>
          <MoneyText value={expValue != null && expValue > 0 ? -expValue : expValue}
            className={`mt-1 block leading-7 wrap-anywhere transition-all ${active === "expense" ? "text-2xl" : "text-base"} ${expValue != null && expValue > 0 ? "text-[var(--danger)]" : "text-[var(--ink)]"}`} />
        </button>
        {hasIncome && (
          <button type="button" aria-pressed={active === "income"} onClick={() => setMetric("income")}
            className={`min-w-0 cursor-pointer border-b-2 pb-3 text-right transition-opacity ${active === "income" ? "border-[var(--income)] opacity-100" : "border-transparent opacity-60 hover:opacity-90"}`}>
            <span>{hovered ? `${dayLabel} 当日收入` : "近 7 天日均收入"}</span>
            <MoneyText value={incValue} signed
              className={`mt-1 block leading-7 wrap-anywhere transition-all ${active === "income" ? "text-2xl" : "text-base"} ${(incValue ?? 0) > 0 ? "text-[var(--income)]" : "text-[var(--ink)]"}`} />
          </button>
        )}
      </div>
      <SmoothAreaChart rows={rows} field={active === "income" ? "income_cents" : "expense_cents"} height={176}
        color={active === "income" ? "var(--income)" : "var(--danger)"}
        emptyText={active === "income" ? "近 7 日暂无收入记录" : "近 7 日暂无支出记录"} onHoverPoint={setHovered} />
    </div>
  )
}

export function BudgetCard({ data, switching }: { data: WidgetsBundle; switching: boolean }) {
  const budget = data.budget
  if (!budget || budget.status === "unset") {
    return (
      <EmptyState size="card" title="尚未设置" className="flex-1 flex-col" action={
        <Link
          to={`/budgets?month=${encodeURIComponent(data.month)}`}
          className="inline-flex h-10 items-center justify-center rounded-[var(--radius-chip)] bg-[var(--slot)] px-3 text-[13px] font-medium text-[var(--ink)] no-underline motion-safe:transition-colors hover:bg-[var(--slot-hover)]"
        >
          设置月度预算
        </Link>
      } />
    )
  }
  const limit = budget.limit_cents ?? budget.monthly_limit_cents ?? 0
  const over = budget.remaining_cents < 0
  const isOver = budget.status === "over" || over
  const isNear = !isOver && budget.status === "near"
  const current = data.month === monthISO()
  return (
    <div className="flex flex-1 flex-col gap-4 text-xs tabular-nums text-[var(--muted)]">
      <div className="flex items-center gap-4 max-sm:gap-3.5">
        <ArcGauge
          size={128}
          strokeWidth={9.5}
          percent={budget.usage_percent}
          pacePercent={budget.month_progress_percent}
          paceTitle={`月进度 ${budget.month_progress_percent}%`}
          tone={isOver ? "danger" : isNear ? "warn" : "accent"}
          label={`${budget.usage_percent}%`}
          sub="已用"
        />
        <div className="min-w-0 flex-1">
          <span>{switching && `${data.month} · `}{over ? "已超支" : "剩余可用"}</span>
          <MoneyText value={Math.abs(budget.remaining_cents)} big
            className={`mt-1 wrap-anywhere ${over ? "text-[var(--danger)]" : "text-[var(--ink)]"}`} />
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11.5px] tabular-nums text-[var(--muted)]">
            <span>月进度 {budget.month_progress_percent}%</span>
            {(isOver || isNear) && (
              <Badge tone={isOver ? "danger" : "warn"} className="px-1.5 py-0 text-[10.5px] leading-4">
                {isOver ? "已超支" : "接近上限"}
              </Badge>
            )}
          </div>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2 border-t border-[var(--edge)] pt-3">
        <div className="rounded-[var(--radius-slot)] border border-[var(--edge)] bg-[var(--bg)]/60 px-3 py-2">
          <div className="text-[11.5px] text-[var(--muted)]">总预算</div>
          <MoneyText value={limit} className="mt-0.5 block wrap-anywhere text-[13.5px] text-[var(--ink)]" />
        </div>
        <div className="rounded-[var(--radius-slot)] border border-[var(--edge)] bg-[var(--bg)]/60 px-3 py-2">
          <div className="text-[11.5px] text-[var(--muted)]">已花</div>
          <MoneyText value={budget.spent_cents} className="mt-0.5 block wrap-anywhere text-[13.5px] text-[var(--ink)]" />
        </div>
        {current && !over && (
          <div className="rounded-[var(--radius-slot)] border border-[var(--edge)] bg-[var(--bg)]/60 px-3 py-2">
            <div className="text-[11.5px] text-[var(--muted)]">日均可用</div>
            <MoneyText value={budget.daily_available_cents} className="mt-0.5 block wrap-anywhere text-[13.5px] text-[var(--ink)]" />
          </div>
        )}
        {current && !over && typeof budget.days_remaining === "number" && (
          <div className="rounded-[var(--radius-slot)] border border-[var(--edge)] bg-[var(--bg)]/60 px-3 py-2">
            <div className="text-[11.5px] text-[var(--muted)]">剩余天数</div>
            <span className="mt-0.5 block text-[13.5px] font-semibold text-[var(--ink)]">{budget.days_remaining} 天</span>
          </div>
        )}
      </div>
    </div>
  )
}

export function SpendingCard({ data }: { data: WidgetsBundle }) {
  const nav = useNavigate()
  const { prefs } = useApp()
  const items = (data.top_categories ?? []).map((row, index) => ({
    id: String(row.category_id ?? ""),
    label: row.name,
    icon: <EntityIcon name={row.icon} size="sm" />,
    valueCents: row.amount_cents,
    sharePct: row.percent,
    color: prefs.accent === "mono"
      ? `color-mix(in srgb, var(--ink) ${monoOpacity(index) * 100}%, transparent)`
      : `color-mix(in srgb, var(--accent) ${Math.round(monoOpacity(index) * 100)}%, transparent)`,
  }))
  return (
    <ThinScrollArea className="max-h-[292px] pr-1">
      <BarList
        embedded
        mode="amount"
        items={items}
        emptyText="暂无分类数据"
        hidden={prefs.hide_amounts}
        onSelect={({ id }) => {
          const qs = new URLSearchParams({ month: data.month })
          if (id) qs.set("category_id", id)
          nav(`/ledger?${qs}`)
        }}
      />
    </ThinScrollArea>
  )
}

export function RecentCard({ data }: { data: WidgetsBundle }) {
  const { prefs } = useApp()
  const [selected, setSelected] = useState<Partial<Transaction>>()
  const rows = data.recent_transactions ?? []
  return (
    <div className="-mx-2 flex flex-col divide-y divide-[var(--edge)]">
      {!rows.length && <EmptyState size="card" title="暂无交易" />}
      {rows.map((t, idx) => {
        const transfer = t.type === "transfer"
        const remark = t.remark?.includes(" · ") ? t.remark.split(" · ", 1)[0].trim() || t.remark : t.remark
        const title = remark || t.category_name || (transfer ? `${t.account_name || "转出账户"} → ${t.to_account_name || "转入账户"}` : "未命名")
        const date = t.occurred_on?.startsWith(data.month.slice(0, 4) + "-") ? t.occurred_on.slice(5) : t.occurred_on
        const subtitle = [date, transfer ? undefined : (t.category_name || t.account_name)].filter(Boolean).join(" · ")
        const iconHint = !transfer && (!t.category_icon || t.category_icon === "tag") ? t.category_name || t.remark : undefined
        const icon = <EntityIcon name={t.category_icon || (transfer ? "transfer" : "tag")} hint={iconHint} size="sm" />
        // LedgerItemRow 强制显示收支符号，转账需保持中性且整行可点击；外层无圆角 div 保证分割线两端平直。
        if (t.type === "transfer" || t.amount_cents == null) return (
          <div key={t.id ?? idx} className="py-0.5 first:pt-0 last:pb-0">
            <button type="button" onClick={() => setSelected(t)}
              className="flex w-full min-w-0 items-center gap-2 rounded-[var(--radius-slot)] px-2 py-2.5 text-left text-sm text-[var(--ink)] cursor-pointer transition-[background-color,scale] duration-150 ease-[var(--ease-out-strong)] motion-safe:active:scale-[0.99] hover:bg-[var(--slot)] active:bg-[var(--slot)]">
              {icon}
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{title}</span>
                <span className="mt-1 block truncate text-xs text-[var(--muted)]">{subtitle}</span>
              </span>
              <span className="max-w-[52%] truncate font-medium tabular-nums">
                {formatBlockMoney(t.amount_cents, { hidden: prefs.hide_amounts })}
              </span>
            </button>
          </div>
        )
        return (
          <div key={t.id ?? idx} className="py-0.5 first:pt-0 last:pb-0">
            <LedgerItemRow
              icon={icon}
              title={title}
              subtitle={subtitle}
              amountCents={t.amount_cents}
              type={t.refund_of_id ? "refund" : t.type}
              badges={t.refund_of_id ? [{ label: "退款" }] : t.refunded_cents ? [{ label: "已退" }] : undefined}
              hidden={prefs.hide_amounts}
              onClick={() => setSelected(t)}
            />
          </div>
        )
      })}
      {selected && <RecentTransactionDetail month={data.month} preview={selected} close={() => setSelected(undefined)} />}
    </div>
  )
}
