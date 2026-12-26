import { Link } from "react-router-dom"
import { ChevronRight } from "lucide-react"
import { CardTitle, Tip } from "@/components/ui"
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
  const counts = [
    a?.expiring_soon_count && `临期 ${a.expiring_soon_count}`,
    a?.expired_count && `过期 ${a.expired_count}`,
    a?.restock_count && `待买 ${a.restock_count}`,
  ].filter(Boolean)
  return (
    <BentoCard span={span} className="flex-row items-center gap-2 self-start py-2 max-md:py-2">
      <CardTitle className="shrink-0">{WIDGET_TITLES[id]}</CardTitle>
      <Link to={href} className="min-w-0 flex-1 py-2 text-right text-sm tabular-nums wrap-anywhere text-[var(--muted)] hover:underline">
        {id === "inventory_alerts" ? counts.join(" · ") || "暂无提醒" : (
          <>待还 {a?.upcoming_bills_count ?? 0} 笔 · <MoneyText value={a?.upcoming_bills_cents ?? 0} className="text-[var(--ink)]" /></>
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
