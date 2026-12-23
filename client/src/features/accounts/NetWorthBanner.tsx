import { useApp } from "@/core"
import type { Account, NetWorthSummary } from "@/types/api"
import { BentoCard, MoneyText, SegmentedBar } from "@/components/bento"
import { isLiabilityType } from "./api"

export function NetWorthBanner({
  netWorth,
  accounts = [],
  activeAccountId,
  onSelectAccount,
}: {
  netWorth?: NetWorthSummary
  accounts?: Account[]
  activeAccountId?: number
  onSelectAccount?: (id: number) => void
}) {
  const hidden = useApp().prefs.hide_amounts
  const assets = netWorth?.total_assets_cents ?? 0
  const liabilities = netWorth?.total_liabilities_cents ?? 0
  const segments = accounts
    .filter(a => !a.is_archived && !isLiabilityType(a.type) && a.balance_cents > 0)
    .sort((a, b) => b.balance_cents - a.balance_cents)
    .map(a => ({ key: String(a.id), label: a.name, value: a.balance_cents }))

  return (
    <BentoCard span={12}>
      <div className="grid items-center gap-5 md:grid-cols-12">
        <div className="min-w-0 md:col-span-5">
          <div className="mb-2 flex items-center gap-2 text-[12.5px] font-medium text-[var(--muted)]">
            净资产
            {assets > 0 && liabilities > 0 && (
              <span className="rounded-full bg-[var(--slot)] px-2 py-0.5 text-xs tabular-nums">
                负债率 {hidden ? "••" : `${(liabilities / assets * 100).toFixed(1)}%`}
              </span>
            )}
          </div>
          <MoneyText value={netWorth?.net_assets_cents ?? 0} big className="wrap-anywhere" />
        </div>
        <div className="grid min-w-0 gap-3 md:col-span-7">
          <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs text-[var(--muted)]">
            <span>总资产 <MoneyText value={assets} className="ml-1 text-base text-[var(--ink)]" /></span>
            <span>总负债 <MoneyText value={liabilities} className="ml-1 text-base text-[var(--ink)]" /></span>
          </div>
          <SegmentedBar
            segments={hidden ? [] : segments}
            showLegend
            activeKey={String(activeAccountId ?? "")}
            onSelect={onSelectAccount && (key => {
              const id = Number(key)
              if (id > 0) onSelectAccount(id)
            })}
          />
        </div>
      </div>
    </BentoCard>
  )
}
