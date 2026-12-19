import type { Account, NetWorthSummary } from "@/types/api"
import { BentoCard, MoneyText, SegmentedBar, StatTile } from "@/components/bento"
import { Badge } from "@/components/ui"
import { isLiabilityType } from "./api"

export function NetWorthBanner({
  netWorth,
  accounts = [],
}: {
  netWorth?: NetWorthSummary
  accounts?: Account[]
}) {
  const assets = netWorth?.total_assets_cents ?? 0
  const liabilities = netWorth?.total_liabilities_cents ?? 0
  const net = netWorth?.net_assets_cents ?? 0
  const posAssets = Math.max(0, assets)
  const posLiabilities = Math.max(0, liabilities)
  const total = posAssets + posLiabilities
  const assetShare = total > 0 ? Math.round((posAssets / total) * 100) : 0

  const activeAccounts = accounts.filter((a) => !a.is_archived)
  const assetAccounts = activeAccounts
    .filter((a) => !isLiabilityType(a.type) && a.balance_cents > 0)
    .sort((a, b) => b.balance_cents - a.balance_cents)
  const totalCreditLimit = activeAccounts.reduce((sum, a) => sum + Math.max(0, a.credit_limit_cents ?? 0), 0)
  const creditDebt = activeAccounts
    .filter((a) => a.type === "credit")
    .reduce((sum, a) => sum + Math.max(0, a.balance_cents), 0)
  const creditUsage = totalCreditLimit > 0 ? Math.round((creditDebt / totalCreditLimit) * 100) : null

  const topSegments = assetAccounts.slice(0, 4).map((acc) => ({
    key: String(acc.id),
    label: acc.name,
    value: acc.balance_cents,
  }))
  const otherAssets = assetAccounts.slice(4).reduce((sum, acc) => sum + acc.balance_cents, 0)
  if (otherAssets > 0) {
    topSegments.push({ key: "other", label: "其他资产", value: otherAssets })
  }
  const segments =
    topSegments.length > 0
      ? topSegments
      : total > 0
        ? [
            { key: "assets", label: "总资产", value: posAssets, color: "var(--accent)" },
            { key: "liabilities", label: "总负债", value: posLiabilities, color: "var(--ink)", opacity: 0.28 },
          ]
        : []

  return (
    <BentoCard span={12}>
      <div className="grid grid-cols-12 items-center gap-5 max-md:grid-cols-1 max-md:gap-4">
        <div className="col-span-5 flex flex-col gap-2 max-md:col-span-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[13px] font-semibold text-[var(--ink-secondary)]">净资产</span>
            {total > 0 && <Badge tone="accent">净值率 {assetShare}%</Badge>}
            <Badge tone="neutral">{activeAccounts.length} 个在用</Badge>
          </div>
          <MoneyText value={net} big />
        </div>

        <div className="col-span-7 flex flex-col gap-3 max-md:col-span-1">
          <div className="grid grid-cols-2 gap-2.5 max-sm:grid-cols-1">
            <StatTile
              label="总资产"
              dotColor="var(--accent)"
              value={<MoneyText value={assets} />}
              hint={`${assetAccounts.length} 个正向资产账户`}
            />
            <StatTile
              label="总负债"
              dotColor="var(--ink)"
              value={<MoneyText value={liabilities} />}
              hint={creditUsage !== null ? `信用额度已用 ${creditUsage}%` : `净资产占比 ${assetShare}%`}
            />
          </div>
          {segments.length > 0 && (
            <div className="rounded-[14px] bg-[var(--slot)]/45 px-3.5 py-2.5">
              <div className="mb-1.5 text-[11.5px] font-medium text-[var(--muted)]">资产账户分布</div>
              <SegmentedBar segments={segments} heightClass="h-2.5" showLegend />
            </div>
          )}
        </div>
      </div>
    </BentoCard>
  )
}
