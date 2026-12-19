import type { NetWorthSummary } from "@/types/api"
import { BentoCard, MoneyText } from "@/components/bento"
import { Badge } from "@/components/ui"

export function NetWorthBanner({ netWorth }: { netWorth?: NetWorthSummary }) {
  const assets = netWorth?.total_assets_cents ?? 0
  const liabilities = netWorth?.total_liabilities_cents ?? 0
  const net = netWorth?.net_assets_cents ?? 0
  const posAssets = Math.max(0, assets)
  const posLiabilities = Math.max(0, liabilities)
  const total = posAssets + posLiabilities
  const assetShare = total > 0 ? Math.round((posAssets / total) * 100) : 0
  const debtShare = total > 0 ? 100 - assetShare : 0

  return (
    <BentoCard
      span={12}
      title="净资产"
      action={total > 0 ? <Badge tone="neutral">资产占比 {assetShare}%</Badge> : undefined}
    >
      <div className="flex flex-col gap-4">
        <MoneyText value={net} big />
        <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-[var(--slot)]" aria-hidden="true">
          {total > 0 ? (
            <>
              <div
                className="h-full bg-[var(--accent)] transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]"
                style={{ width: `${assetShare}%` }}
              />
              {posLiabilities > 0 && (
                <div
                  className="h-full bg-[var(--ink)]/28 transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]"
                  style={{ width: `${debtShare}%` }}
                />
              )}
            </>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 text-[13px]">
          <div className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-[var(--accent)]" aria-hidden="true" />
            <span className="text-[var(--muted)]">总资产</span>
            <MoneyText value={assets} className="text-[var(--ink)]" />
          </div>
          <div className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-[var(--ink)]/28" aria-hidden="true" />
            <span className="text-[var(--muted)]">总负债</span>
            <MoneyText value={liabilities} className="text-[var(--ink)]" />
          </div>
        </div>
      </div>
    </BentoCard>
  )
}
