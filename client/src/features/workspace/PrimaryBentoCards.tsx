import { useState } from "react"
import { Link, useNavigate } from "react-router-dom"
import { useQuery } from "@tanstack/react-query"
import { ArcGauge, EntityIcon, MoneyText } from "@/components/bento"
import { monoOpacity } from "@/components/bento/chartPalette"
import { BarList, formatBlockMoney, LedgerItemRow } from "@/components/blocks"
import { Badge, EmptyState, ThinScrollArea } from "@/components/ui"
import { monthISO, useApp } from "@/core"
import { RecentTransactionDetail } from "@/features/transactions"
import { api } from "@/platform/bridge"
import type { BudgetsResponse, CategoryBudget, Transaction, WidgetsBundle } from "@/types/api"

export { MonthlyFlowCard } from "./MonthlyFlowCard"

const riskOrder: Record<CategoryBudget["status"], number> = { over: 0, near: 1, normal: 2, unset: 3 }

export function BudgetCard({ data, switching }: { data: WidgetsBundle; switching: boolean }) {
  const budget = data.budget
  const monthQs = encodeURIComponent(data.month)
  const budgetsQuery = useQuery<BudgetsResponse>({
    queryKey: [`budgets?month=${monthQs}`],
    queryFn: () => api(`budgets?month=${monthQs}`),
    enabled: Boolean(budget && budget.status !== "unset"),
    staleTime: 60_000,
    retry: false,
  })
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
  const cats = [...(budgetsQuery.data?.categories ?? [])].sort(
    (a, b) => (riskOrder[a.status] - riskOrder[b.status]) || (b.usage_percent - a.usage_percent),
  )

  return (
    <div className="flex flex-1 flex-col gap-3 text-xs tabular-nums text-[var(--muted)]">
      <div className="flex items-center gap-3.5">
        <ArcGauge
          size={106}
          strokeWidth={8.5}
          percent={budget.usage_percent}
          pacePercent={budget.month_progress_percent}
          paceTitle={`月进度 ${budget.month_progress_percent}%`}
          tone={isOver ? "danger" : isNear ? "warn" : "accent"}
          label={`${budget.usage_percent}%`}
          sub="已用"
        />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span>{switching && `${data.month} · `}{over ? "已超支" : "剩余可用"}</span>
            {(isOver || isNear) && (
              <Badge tone={isOver ? "danger" : "warn"} className="px-1.5 py-0 text-[10.5px] leading-4">
                {isOver ? "已超支" : "接近上限"}
              </Badge>
            )}
          </div>
          <MoneyText value={Math.abs(budget.remaining_cents)} big
            className={`mt-0.5 wrap-anywhere ${over ? "text-[var(--danger)]" : "text-[var(--ink)]"}`} />
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-[var(--muted)]">
            <span>已花 <MoneyText value={budget.spent_cents} className="text-[var(--ink-secondary)]" /> / <MoneyText value={limit} /></span>
            {current && !over && (
              <span>· 日均 <MoneyText value={budget.daily_available_cents} className="text-[var(--ink-secondary)]" /></span>
            )}
            {current && !over && typeof budget.days_remaining === "number" && (
              <span>· 剩 {budget.days_remaining} 天</span>
            )}
          </div>
        </div>
      </div>
      {cats.length > 0 && (
        <ThinScrollArea className="max-h-[164px] border-t border-[var(--edge)] pt-2.5 pr-1">
          <div className="flex flex-col gap-2">
            {cats.map((c) => {
              const barTone = c.status === "over" ? "bg-[var(--danger)]" : c.status === "near" ? "bg-[var(--warn)]" : "bg-[var(--accent)]"
              const pctTone = c.status === "over" ? "text-[var(--danger)]" : c.status === "near" ? "text-[var(--warn)]" : "text-[var(--muted)]"
              return (
                <Link
                  key={c.id}
                  to={`/ledger?month=${encodeURIComponent(data.month)}&category_id=${c.category_id}`}
                  className="group flex flex-col gap-1 rounded-[var(--radius-slot)] px-1.5 py-1 no-underline transition-colors hover:bg-[var(--slot)]/70"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex min-w-0 items-center gap-1.5">
                      <EntityIcon name={c.category_icon} hint={c.category_name} size="sm" className="size-5 shrink-0 rounded-[6px] [&_svg]:size-3" />
                      <span className="truncate text-[12.5px] font-medium text-[var(--ink)]">{c.category_name}</span>
                      {(c.status === "over" || c.status === "near") && (
                        <Badge tone={c.status === "over" ? "danger" : "warn"} className="px-1 py-0 text-[10px] leading-4">
                          {c.status === "over" ? "超支" : "预警"}
                        </Badge>
                      )}
                    </span>
                    <span className="inline-flex shrink-0 items-baseline gap-1.5 text-[11.5px]">
                      <span className="text-[var(--muted)]">
                        <MoneyText value={c.spent_cents} className="text-[var(--ink-secondary)]" /> / <MoneyText value={c.limit_cents} />
                      </span>
                      <span className={`font-semibold ${pctTone}`}>{c.usage_percent}%</span>
                    </span>
                  </div>
                  <div className="h-[4px] overflow-hidden rounded-full bg-[var(--slot)]">
                    <div className={`h-full rounded-full transition-[width] duration-500 ease-out ${barTone}`}
                      style={{ width: `${Math.min(100, Math.max(c.spent_cents > 0 ? 3 : 0, c.usage_percent))}%` }} />
                  </div>
                </Link>
              )
            })}
          </div>
        </ThinScrollArea>
      )}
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
