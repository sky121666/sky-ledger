import { Link } from "react-router-dom"
import { EntityIcon, MoneyText } from "@/components/bento"
import { Badge } from "@/components/ui"
import type { WidgetsBundle } from "@/types/api"

export function NetWorthCard({ data }: { data: WidgetsBundle }) {
  const nw = data.net_worth
  const assets = Math.max(0, nw?.total_assets_cents ?? 0)
  const liabilities = Math.max(0, nw?.total_liabilities_cents ?? 0)
  const total = assets + liabilities
  const assetShare = total > 0 ? Math.min(100, Math.round((assets / total) * 100)) : 100

  return (
    <div className="flex flex-1 flex-col justify-between gap-4">
      <MoneyText value={nw?.net_assets_cents} big />
      <div className="flex flex-col gap-2.5">
        <div className="h-2 overflow-hidden rounded-full bg-[var(--slot)]">
          <div
            className="h-full rounded-full bg-[var(--accent)] transition-all duration-500"
            style={{ width: `${assetShare}%` }}
          />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-[12px] bg-[var(--slot)] px-3 py-2">
            <div className="text-[11.5px] font-medium text-[var(--muted)]">资产</div>
            <MoneyText value={nw?.total_assets_cents} className="mt-0.5 block text-[13.5px] text-[var(--ink)]" />
          </div>
          <div className="rounded-[12px] bg-[var(--slot)] px-3 py-2">
            <div className="text-[11.5px] font-medium text-[var(--muted)]">负债</div>
            <MoneyText value={nw?.total_liabilities_cents} className="mt-0.5 block text-[13.5px] text-[var(--ink)]" />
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
        className="inline-flex h-12 items-center justify-center rounded-[14px] bg-[var(--slot)] text-[13.5px] font-medium text-[var(--ink)] no-underline transition-colors hover:bg-[var(--slot-hover)]"
      >
        添加账户
      </Link>
    )
  }
  return (
    <div className="grid grid-cols-2 gap-2.5 max-sm:grid-cols-1">
      {list.map((acc) => (
        <Link
          key={acc.id}
          to={`/accounts?account_id=${acc.id}`}
          className="flex min-w-0 items-center gap-2.5 rounded-[14px] border border-[var(--edge)] bg-[var(--slot)]/75 px-3 py-2.5 no-underline transition-colors hover:border-[var(--edge-strong)] hover:bg-[var(--slot)]"
        >
          <EntityIcon name={acc.icon} size="sm" className="shrink-0 bg-[var(--card)]" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-[12px] font-medium text-[var(--muted)]">{acc.name}</span>
              {acc.is_liability && (
                <span className="shrink-0 rounded bg-[var(--warn-soft)] px-1 py-px text-[10px] font-medium text-[var(--warn)]">
                  欠款
                </span>
              )}
            </div>
            <MoneyText value={acc.balance_cents} className="mt-0.5 block truncate text-[13.5px] text-[var(--ink)]" />
          </div>
        </Link>
      ))}
    </div>
  )
}

export function InventoryAlertsCard({ data }: { data: WidgetsBundle }) {
  const a = data.alerts
  const total = (a?.expiring_soon_count ?? 0) + (a?.expired_count ?? 0) + (a?.restock_count ?? 0)
  return (
    <div className="flex flex-1 flex-col justify-between gap-4">
      <strong className="block text-[clamp(28px,3vw,38px)] leading-[1.15] font-bold tabular-nums tracking-[-0.04em] text-[var(--ink)]">
        {total}
      </strong>
      <div className="flex flex-wrap gap-2">
        <Badge tone="warn">临期 {a?.expiring_soon_count ?? 0}</Badge>
        <Badge tone="danger">过期 {a?.expired_count ?? 0}</Badge>
        <Badge tone="neutral">待买 {a?.restock_count ?? 0}</Badge>
      </div>
    </div>
  )
}

export function LiabilitiesDueCard({ data }: { data: WidgetsBundle }) {
  const a = data.alerts
  return (
    <div className="flex flex-1 flex-col justify-between gap-4">
      <MoneyText value={a?.upcoming_bills_cents ?? 0} big />
      <div>
        <Badge tone={a?.upcoming_bills_count ? "warn" : "neutral"}>
          待还 {a?.upcoming_bills_count ?? 0} 笔
        </Badge>
      </div>
    </div>
  )
}
