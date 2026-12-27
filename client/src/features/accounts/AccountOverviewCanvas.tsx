import { Link } from "react-router-dom"
import { ArrowUpRight } from "lucide-react"
import { accountKindLabels, useApp } from "@/core"
import { EntityIcon, MoneyText, SegmentedBar } from "@/components/bento"
import type { Account, NetWorthSummary } from "@/types/api"
import { AccountNetWorthTrend } from "./AccountNetWorthTrend"
import { isLiabilityType } from "./api"

const links = [
  ["/tools/installments", "分期计划"],
  ["/tools/lendings", "往来借条"],
  ["/tools/portfolio", "投资持仓"],
  ["/tools/cards", "信用卡账单"],
]

export function DebtRatio({ netWorth }: { netWorth?: NetWorthSummary }) {
  const hidden = useApp().prefs.hide_amounts
  const assets = netWorth?.total_assets_cents ?? 0
  const liabilities = netWorth?.total_liabilities_cents ?? 0
  if (assets <= 0 || liabilities <= 0) return null
  return (
    <span className="rounded-full bg-[var(--slot)] px-2 py-0.5 text-xs tabular-nums text-[var(--muted)]">
      负债率 {hidden ? "••" : `${(liabilities / assets * 100).toFixed(1)}%`}
    </span>
  )
}

export function AccountOverviewCanvas({ accounts, netWorth, onSelectAccount }: {
  accounts: Account[]
  netWorth?: NetWorthSummary
  onSelectAccount: (id: number) => void
}) {
  const hidden = useApp().prefs.hide_amounts
  const active = accounts.filter(a => !a.is_archived)
  const hasLendings = (netWorth?.lending_receivable_cents ?? 0) > 0 || (netWorth?.lending_payable_cents ?? 0) > 0
  const groups = [
    { title: "资产", rows: active.filter(a => !isLiabilityType(a.type)) },
    { title: "负债", rows: active.filter(a => isLiabilityType(a.type)) },
  ]
  const segments = groups[0].rows.filter(a => a.balance_cents > 0)
    .map(a => ({ key: String(a.id), label: a.name, value: a.balance_cents }))

  return (
    <section className="flex min-w-0 flex-col gap-6 p-5 lg:p-7">
      <header className="flex flex-wrap items-end justify-between gap-5">
        <div className="min-w-0">
          <h2 className="mb-2 flex items-center gap-2 text-sm font-medium">
            净资产 <DebtRatio netWorth={netWorth} />
          </h2>
          <MoneyText value={netWorth?.net_assets_cents ?? 0} big className="wrap-anywhere" />
        </div>
        <dl className="flex flex-wrap gap-5 text-xs text-[var(--muted)]">
          <div>
            <dt>总资产</dt>
            <dd className="mt-1 text-base text-[var(--ink)]"><MoneyText value={netWorth?.total_assets_cents ?? 0} /></dd>
          </div>
          <div>
            <dt>总负债</dt>
            <dd className="mt-1 text-base text-[var(--ink)]">
              <MoneyText
                value={(netWorth?.total_liabilities_cents ?? 0) > 0 ? -(netWorth!.total_liabilities_cents) : 0}
                className={(netWorth?.total_liabilities_cents ?? 0) > 0 ? "text-[var(--danger)]" : undefined}
              />
            </dd>
          </div>
        </dl>
      </header>

      <div className="border-t border-[var(--edge)] pt-5">
        <AccountNetWorthTrend excludeLendingsNote={hasLendings} />
      </div>

      <section aria-label="资产构成">
        <div className="mb-3 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <h3 className="text-sm font-semibold">资产构成</h3>
          {hasLendings && <span className="text-[11.5px] text-[var(--muted)]">不含往来借条</span>}
        </div>
        <SegmentedBar segments={hidden ? [] : segments} heightClass="h-4" showLegend onSelect={key => onSelectAccount(Number(key))} />
      </section>

      {groups.map(({ title, rows }) => {
        if (!rows.length) return null
        const total = rows.reduce((sum, a) => sum + Math.max(0, a.balance_cents), 0)
        return (
          <section key={title} aria-label={title + "明细"} className="divide-y divide-[var(--edge)]">
            <h3 className="grid grid-cols-3 pb-2 text-xs font-medium text-[var(--muted)]">
              <span>{title}账户</span><span className="text-right">{title}占比</span><span className="text-right">余额</span>
            </h3>
            {rows.map(account => {
              const share = hidden || !total ? 0 : Math.max(0, account.balance_cents) / total * 100
              return (
                <button key={account.id} type="button" onClick={() => onSelectAccount(account.id)}
                  className="grid w-full cursor-pointer grid-cols-3 items-center py-3 text-left text-sm hover:bg-[var(--slot)]">
                  <span className="flex min-w-0 items-center gap-2">
                    <EntityIcon name={account.icon} hint={account.name} size="sm" />
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{account.name}</span>
                      <span className="text-xs text-[var(--muted)]">{accountKindLabels[account.type] ?? account.type}</span>
                    </span>
                  </span>
                  <span className="flex items-center justify-end gap-2 pl-2 text-xs tabular-nums text-[var(--muted)]">
                    <span aria-hidden className="hidden h-1 flex-1 rounded-full bg-[var(--slot)] sm:block">
                      <span className={`block h-full rounded-full ${title === "负债" ? "bg-[var(--tone-rose)]" : "bg-[var(--accent)]"}`} style={{ width: `${share}%` }} />
                    </span>
                    <span className="w-12 text-right">{hidden ? "••" : `${share.toFixed(1)}%`}</span>
                  </span>
                  <MoneyText
                    value={title === "负债" && account.balance_cents > 0 ? -account.balance_cents : account.balance_cents}
                    className={`pl-2 text-right wrap-anywhere ${title === "负债" && account.balance_cents > 0 ? "text-[var(--danger)]" : ""}`}
                  />
                </button>
              )
            })}
          </section>
        )
      })}

      <nav className="flex flex-wrap gap-5 border-t border-[var(--edge)] pt-4 text-[13px] text-[var(--muted)]">
        {links.map(([to, label]) => (
          <Link key={to} to={to} className="inline-flex items-center gap-1 hover:text-[var(--ink)]">
            {label}<ArrowUpRight size={14} />
          </Link>
        ))}
      </nav>
    </section>
  )
}
