import { useApp } from "@/core"
import type { Account, NetWorthSummary } from "@/types/api"
import { BentoCard, MoneyText, SegmentedBar, StatTile } from "@/components/bento"
import { isLiabilityType } from "./api"

export function NetWorthBanner({
  netWorth,
  accounts = [],
}: {
  netWorth?: NetWorthSummary
  accounts?: Account[]
}) {
  const hidden = useApp().prefs.hide_amounts
  const assets = netWorth?.total_assets_cents ?? 0
  const liabilities = netWorth?.total_liabilities_cents ?? 0
  const net = netWorth?.net_assets_cents ?? 0
  const posAssets = Math.max(0, assets)
  const posLiabilities = Math.max(0, liabilities)
  const total = posAssets + posLiabilities

  const assetAccounts = accounts
    .filter((a) => !a.is_archived && !isLiabilityType(a.type) && a.balance_cents > 0)
    .sort((a, b) => b.balance_cents - a.balance_cents)
  const topSegments = assetAccounts.slice(0, 4).map((acc) => ({
    key: String(acc.id),
    label: acc.name,
    value: acc.balance_cents,
  }))
  const otherAssets = assetAccounts.slice(4).reduce((sum, acc) => sum + acc.balance_cents, 0)
  if (otherAssets > 0) {
    topSegments.push({ key: "other", label: "其他", value: otherAssets })
  }
  const segments =
    topSegments.length > 0
      ? topSegments
      : total > 0
        ? [
            { key: "assets", label: "资产", value: posAssets, color: "var(--accent)" },
            { key: "liabilities", label: "负债", value: posLiabilities, color: "var(--ink)", opacity: 0.28 },
          ]
        : []

  return (
    <BentoCard span={12}>
      <div className="grid grid-cols-12 items-center gap-5 max-md:grid-cols-1 max-md:gap-4">
        <div className="col-span-5 flex flex-col gap-1.5 max-md:col-span-1">
          <span className="text-[12.5px] font-medium text-[var(--muted)]">净资产</span>
          <MoneyText value={net} big />
        </div>

        <div className="col-span-7 min-w-0 flex flex-col gap-3 max-md:col-span-1">
          <div className="grid grid-cols-2 gap-2.5 max-sm:grid-cols-1">
            <StatTile label="总资产" dotColor="var(--accent)" value={<MoneyText value={assets} />} />
            <StatTile label="总负债" dotColor="var(--ink)" value={<MoneyText value={liabilities} />} />
          </div>
          <SegmentedBar segments={hidden ? [] : segments} showLegend heightClass="h-2" />
        </div>
      </div>
    </BentoCard>
  )
}
