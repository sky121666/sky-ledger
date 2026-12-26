import { useState } from "react"
import { ChevronRight, PieChart } from "lucide-react"
import { DebtRatio } from "./AccountOverviewCanvas"
import { accountKindLabels, cn, useApp } from "@/core"
import { EntityIcon, MoneyText } from "@/components/bento"
import { SegmentedControl } from "@/components/ui"
import type { Account, NetWorthSummary } from "@/types/api"
import { isLiabilityType } from "./api"
import { AccountRowMenu, type AccountRowActions } from "./AccountRowMenu"

const filters = { all: "全部", assets: "资产", liabilities: "负债" }
type Filter = keyof typeof filters

function AccountRow({ account, active = false, onSelect, actions }: {
  account: Account
  active?: boolean
  onSelect: (id: number) => void
  actions?: AccountRowActions
}) {
  const hidden = useApp().prefs.hide_amounts
  const limit = account.credit_limit_cents
  const liability = isLiabilityType(account.type)
  const debt = liability && account.balance_cents > 0
  const used = limit > 0 ? Math.max(0, account.balance_cents / limit * 100) : 0
  return (
    <div
      className={cn(
        "flex items-center gap-1 py-0.5 first:pt-0 last:pb-0 md:max-lg:rounded-[var(--radius-slot)] md:max-lg:border md:max-lg:border-[var(--edge)]/80 md:max-lg:bg-[var(--slot)]/25 md:max-lg:px-2 md:max-lg:py-1.5 md:max-lg:first:pt-1.5 md:max-lg:last:pb-1.5",
        account.is_archived && "opacity-65",
      )}
    >
      <button
        type="button"
        aria-current={active ? "page" : undefined}
        onClick={() => onSelect(account.id)}
        className={cn(
          "flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-[var(--radius-slot)] px-2 py-2.5 text-left transition-[background-color,box-shadow,scale] duration-150 focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none motion-safe:active:scale-[0.99]",
          active
            ? "bg-[var(--slot)] ring-1 ring-[var(--accent)]/35"
            : "[@media(hover:hover)]:hover:bg-[var(--slot)]/70 active:bg-[var(--slot)]",
        )}
      >
        <EntityIcon name={account.icon} hint={account.name} size="md" />
        <span className="flex min-w-0 flex-1 flex-col gap-1.5">
          <span className="flex items-center justify-between gap-2">
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold text-[var(--ink)]">{account.name}</span>
              <span className="mt-0.5 block text-xs text-[var(--muted)]">
                {accountKindLabels[account.type] ?? account.type}{account.is_archived && " · 已归档"}
              </span>
            </span>
            <MoneyText
              value={debt ? -account.balance_cents : account.balance_cents}
              className={cn("shrink-0 text-right text-sm tabular-nums wrap-anywhere", debt ? "font-semibold text-[var(--danger)]" : "font-semibold text-[var(--ink)]")}
            />
          </span>
          {account.type === "credit" && limit > 0 && (
            <span className="grid w-full gap-1">
              <span aria-hidden className="h-[3px] overflow-hidden rounded-full bg-[var(--slot-hover)]">
                <span className="block h-full rounded-full bg-[var(--tone-rose)]" style={{ width: `${hidden ? 0 : Math.min(100, used)}%` }} />
              </span>
              <span className="flex flex-wrap justify-between gap-1 text-[11.5px] tabular-nums text-[var(--muted)]">
                <span>已用 {hidden ? "••" : `${Math.round(used)}%`}</span>
                <span>可用 <MoneyText value={Math.max(0, limit - account.balance_cents)} /></span>
              </span>
            </span>
          )}
        </span>
      </button>
      {actions && <AccountRowMenu account={account} actions={actions} />}
    </div>
  )
}

export function AccountSidebarList({
  mode, onOverview, netWorth, accounts, activeAccountId, onSelectAccount,
  includeArchived, onIncludeArchivedChange, dimmed, actions,
}: {
  mode?: "overview" | "detail"
  onOverview: () => void
  netWorth?: NetWorthSummary
  accounts: Account[]
  activeAccountId?: number
  onSelectAccount: (id: number) => void
  onFilterSelect?: (id: number) => void
  includeArchived: boolean
  onIncludeArchivedChange: (value: boolean) => void
  dimmed?: boolean
  actions?: AccountRowActions
}) {
  const [filter, setFilter] = useState<Filter>("all")
  const groups = [
    { key: "assets", title: "资产账户", rows: accounts.filter(a => !isLiabilityType(a.type)) },
    { key: "liabilities", title: "信用与负债", rows: accounts.filter(a => isLiabilityType(a.type)) },
  ].filter(group => group.rows.length)
  const mixed = groups.length === 2
  const visible = mixed ? filter : "all"
  const totalAssets = netWorth?.total_assets_cents ?? 0
  const totalLiab = netWorth?.total_liabilities_cents ?? 0

  return (
    <aside className="flex min-w-0 flex-col gap-3">
      {mode ? (
        <button
          type="button"
          aria-current={mode === "overview" ? "page" : undefined}
          onClick={onOverview}
          className={cn(
            "flex w-full cursor-pointer items-center gap-3 rounded-[var(--radius-card)] border border-[var(--edge)] bg-[var(--card)] px-4 py-3.5 text-left shadow-[var(--shadow-card)] transition-[background-color,border-color,box-shadow,scale] duration-150 focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none motion-safe:active:scale-[0.995]",
            mode === "overview"
              ? "border-[var(--accent)]/45 ring-1 ring-[var(--accent)]/20"
              : "[@media(hover:hover)]:hover:bg-[var(--slot)]/50 active:bg-[var(--slot)]",
          )}
        >
          <span className={cn("grid size-9 shrink-0 place-items-center rounded-[var(--radius-slot)] transition-colors", mode === "overview" ? "bg-[var(--accent-soft)] text-[var(--accent)]" : "bg-[var(--slot)] text-[var(--ink-secondary)]")}>
            <PieChart aria-hidden size={17} strokeWidth={1.75} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold text-[var(--ink)]">资产总览</span>
            <span className="mt-0.5 block truncate text-xs text-[var(--muted)]">全部资产与趋势</span>
          </span>
          {mode === "detail" && <ChevronRight aria-hidden size={15} strokeWidth={1.75} className="shrink-0 text-[var(--muted)]" />}
        </button>
      ) : (
        <button
          type="button"
          onClick={onOverview}
          className="grid w-full cursor-pointer gap-2 rounded-[var(--radius-card)] border border-[var(--edge)] bg-[var(--card)] p-4 text-left shadow-[var(--shadow-card)] transition-[background-color,border-color,box-shadow,scale] duration-150 hover:bg-[var(--slot)]/40 focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none motion-safe:active:scale-[0.995] sm:p-5"
        >
          <span className="flex items-center justify-between gap-2 text-xs font-medium text-[var(--muted)]">
            <span>净资产</span>
            <span className="inline-flex items-center gap-1.5">
              <DebtRatio netWorth={netWorth} />
              <span className="inline-flex items-center gap-0.5 rounded-full bg-[var(--slot)] px-2 py-0.5 text-[11.5px] font-medium text-[var(--ink-secondary)]">
                总览
                <ChevronRight aria-hidden size={13} strokeWidth={1.75} />
              </span>
            </span>
          </span>
          <MoneyText value={netWorth?.net_assets_cents ?? 0} big className="wrap-anywhere text-[var(--ink)]" />
          {(totalAssets > 0 || totalLiab > 0) && (
            <span className="mt-1 grid grid-cols-2 gap-3 border-t border-[var(--edge)]/70 pt-2.5 text-xs text-[var(--muted)]">
              <span>总资产 <MoneyText value={totalAssets} className="ml-1 font-semibold text-[var(--ink)]" /></span>
              <span className="text-right">
                总负债 <MoneyText value={totalLiab > 0 ? -totalLiab : 0} className={cn("ml-1 font-semibold", totalLiab > 0 ? "text-[var(--danger)]" : "text-[var(--ink)]")} />
              </span>
            </span>
          )}
        </button>
      )}
      <div className="flex min-w-0 flex-col gap-4 rounded-[var(--radius-card)] border border-[var(--edge)] bg-[var(--card)] p-4 shadow-[var(--shadow-card)] sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {mixed ? (
            <SegmentedControl items={filters} value={visible} onChange={setFilter} className="[&>button]:px-3" />
          ) : (
            <span className="px-1.5 text-xs font-medium text-[var(--muted)]">账户列表</span>
          )}
          <button
            type="button"
            role="switch"
            aria-checked={includeArchived}
            aria-label="包含归档账户"
            onClick={() => onIncludeArchivedChange(!includeArchived)}
            className={cn(
              "cursor-pointer rounded-[var(--radius-chip)] px-2.5 py-1.5 text-xs font-medium transition-colors focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:outline-none",
              includeArchived
                ? "bg-[var(--slot)] text-[var(--ink)]"
                : "text-[var(--muted)] hover:bg-[var(--slot)]/70 hover:text-[var(--ink-secondary)]",
            )}
          >
            含归档
          </button>
        </div>
        <div role="group" aria-label="账户列表" className={cn("grid gap-5 transition-opacity", dimmed && "opacity-70")}>
          {groups.filter(group => visible === "all" || group.key === visible).map(group => {
            const sum = group.rows.reduce((acc, a) => acc + a.balance_cents, 0)
            const isDebt = group.key === "liabilities" && sum > 0
            return (
              <section key={group.key} className="min-w-0">
                <h3 className={cn("mb-1.5 flex flex-wrap items-baseline justify-between gap-2 text-xs font-medium text-[var(--muted)]", actions ? "pl-1.5 pr-[46px] md:max-lg:px-1.5 lg:pr-[38px]" : "px-1.5")}>
                  <span>{group.title}</span>
                  <MoneyText value={isDebt ? -sum : sum} className={isDebt ? "font-semibold text-[var(--danger)]" : "font-medium"} />
                </h3>
                <div className="divide-y divide-[var(--edge)]/60 md:grid md:grid-cols-2 md:gap-2.5 md:divide-y-0 lg:block lg:divide-y lg:divide-[var(--edge)]/60">
                  {group.rows.map(account => (
                    <AccountRow
                      key={account.id}
                      account={account}
                      active={activeAccountId === account.id}
                      onSelect={onSelectAccount}
                      actions={actions}
                    />
                  ))}
                </div>
              </section>
            )
          })}
        </div>
      </div>
    </aside>
  )
}
