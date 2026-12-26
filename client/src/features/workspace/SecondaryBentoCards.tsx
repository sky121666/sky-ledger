import { Link } from "react-router-dom"
import { CalendarClock, ChevronRight, Package } from "lucide-react"
import { Badge, CardTitle, Tip } from "@/components/ui"
import { WIDGET_TITLES } from "@/features/widgetLayout"
import { getWidgetHref } from "./api"
import { BentoCard, EntityIcon, MoneyText } from "@/components/bento"
import type { WidgetsBundle } from "@/types/api"

export function NetWorthCard({ data }: { data: WidgetsBundle }) {
  const nw = data.net_worth
  const assets = Math.max(0, nw?.total_assets_cents ?? 0)
  const liabilities = Math.max(0, nw?.total_liabilities_cents ?? 0)
  const total = assets + liabilities
  const assetShare = total > 0 ? Math.min(100, Math.round((assets / total) * 100)) : 100

  return (
    <div className="flex flex-1 flex-col gap-4">
      <MoneyText value={nw?.net_assets_cents} big />
      <div className="flex flex-col gap-2">
        <div className={`h-2 overflow-hidden rounded-[var(--radius-chip)] ${liabilities > 0 ? "bg-[var(--tone-rose-bg)]" : "bg-[var(--slot)]"}`}>
          <div
            className="h-full rounded-[var(--radius-chip)] bg-[var(--accent)] motion-safe:transition-[width]"
            style={{ width: `${assetShare}%` }}
          />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-[var(--radius-slot)] border border-[var(--edge)] bg-[var(--bg)]/60 px-3 py-2 motion-safe:transition-colors hover:bg-[var(--slot)]/60">
            <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--muted)]">
              <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-[var(--tone-emerald)]" />资产
            </div>
            <MoneyText value={nw?.total_assets_cents} className="mt-0.5 block wrap-anywhere text-[13.5px] text-[var(--ink)]" />
          </div>
          <div className="rounded-[var(--radius-slot)] border border-[var(--edge)] bg-[var(--bg)]/60 px-3 py-2 motion-safe:transition-colors hover:bg-[var(--slot)]/60">
            <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--muted)]">
              <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-[var(--tone-rose)]" />负债
            </div>
            <MoneyText value={nw?.total_liabilities_cents} className="mt-0.5 block wrap-anywhere text-[13.5px] text-[var(--ink)]" />
          </div>
        </div>
      </div>
    </div>
  )
}

export function AccountsCard({ data }: { data: WidgetsBundle }) {
  const list = data.accounts_preview || []
  if (!list.length) {
    return (
      <Link
        to="/accounts"
        className="inline-flex h-11 items-center justify-center rounded-[var(--radius-slot)] border border-dashed border-[var(--edge-strong)] bg-transparent text-[13.5px] font-medium text-[var(--muted)] no-underline motion-safe:transition-colors hover:border-[var(--accent)]/50 hover:bg-[var(--accent-soft)]/40 hover:text-[var(--ink)]"
      >
        添加账户
      </Link>
    )
  }
  return (
    <div className="flex flex-col divide-y divide-[var(--edge)] sm:grid sm:grid-cols-2 sm:gap-2 sm:divide-y-0">
      {list.map((acc) => (
        <Link
          key={acc.id}
          to={`/accounts?account_id=${acc.id}`}
          className="flex min-w-0 items-center gap-3 px-1 py-2.5 no-underline motion-safe:transition-colors hover:bg-[var(--slot)]/60 sm:rounded-[var(--radius-slot)] sm:border sm:border-[var(--edge)] sm:px-3 sm:py-2"
        >
          <EntityIcon name={acc.icon} hint={acc.name} size="sm" />
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            <span className="truncate text-[13.5px] font-medium text-[var(--ink)]">{acc.name}</span>
          </div>
          <MoneyText
            value={acc.is_liability && (acc.balance_cents ?? 0) > 0 ? -acc.balance_cents : acc.balance_cents}
            className={`shrink-0 text-[14px] font-semibold tabular-nums ${acc.is_liability && (acc.balance_cents ?? 0) > 0 ? "text-[var(--danger)]" : (acc.balance_cents ?? 0) < 0 ? "text-[var(--danger)]" : "text-[var(--ink)]"}`}
          />
        </Link>
      ))}
    </div>
  )
}

export function ReminderCard({ id, span, data }: {
  id: "inventory_alerts" | "liabilities_due"
  span: number
  data: WidgetsBundle
}) {
  const href = getWidgetHref(id, data.month)
  const a = data.alerts
  const isInv = id === "inventory_alerts"
  const Icon = isInv ? Package : CalendarClock
  const hasUrgent = isInv ? Boolean((a?.expired_count ?? 0) > 0) : Boolean((a?.upcoming_bills_count ?? 0) > 0)
  const badges = isInv ? [
    (a?.expired_count ?? 0) > 0 && { label: `过期 ${a!.expired_count}`, tone: "danger" as const },
    (a?.expiring_soon_count ?? 0) > 0 && { label: `临期 ${a!.expiring_soon_count}`, tone: "warn" as const },
    (a?.restock_count ?? 0) > 0 && { label: `待买 ${a!.restock_count}`, tone: "neutral" as const },
  ].filter(Boolean) as Array<{ label: string; tone: "danger" | "warn" | "neutral" }> : []

  return (
    <BentoCard span={span} className="flex-row items-center gap-3 self-start py-3 max-md:py-2.5">
      <span
        aria-hidden
        className={`flex size-8 shrink-0 items-center justify-center rounded-[10px] ${
          hasUrgent ? "bg-[var(--danger-soft)] text-[var(--danger)]" : "bg-[var(--slot)] text-[var(--muted)]"
        }`}
      >
        <Icon size={16} strokeWidth={1.75} />
      </span>
      <CardTitle className="shrink-0 text-[13.5px]">{WIDGET_TITLES[id]}</CardTitle>
      <Link to={href} className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-1.5 py-1 text-right text-xs tabular-nums text-[var(--muted)] no-underline hover:text-[var(--ink)]">
        {isInv ? (
          badges.length ? badges.map((b) => (
            <Badge key={b.label} tone={b.tone} className="px-2 py-0.5 text-[11px] font-medium">{b.label}</Badge>
          )) : <span>暂无提醒</span>
        ) : (
          <span className="inline-flex items-center gap-1.5">
            <span>待还 {a?.upcoming_bills_count ?? 0} 笔</span>
            <MoneyText value={a?.upcoming_bills_cents ?? 0} className={`text-[13px] font-semibold ${(a?.upcoming_bills_cents ?? 0) > 0 ? "text-[var(--danger)]" : "text-[var(--ink)]"}`} />
          </span>
        )}
      </Link>
      <Tip label="查看详情">
        <Link to={href} aria-label="展开"
          className="-mr-1.5 inline-flex size-7 shrink-0 items-center justify-center rounded-[var(--radius-chip)] text-[var(--muted)] transition-colors hover:bg-[var(--slot)] hover:text-[var(--ink)]">
          <ChevronRight size={16} strokeWidth={1.75} />
        </Link>
      </Tip>
    </BentoCard>
  )
}
