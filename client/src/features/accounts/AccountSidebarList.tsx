import { useState } from "react"
import { motion } from "motion/react"
import { DebtRatio } from "./AccountOverviewCanvas"
import { accountKindLabels, cn, useApp } from "@/core"
import { EntityIcon, MoneyText } from "@/components/bento"
import { SegmentedControl, Switch } from "@/components/ui"
import type { Account, NetWorthSummary } from "@/types/api"
import { isLiabilityType } from "./api"

const filters = { all: "全部", assets: "资产", liabilities: "负债" }
const accountFeedback = "[@media(hover:hover)]:hover:bg-[var(--slot)] motion-safe:active:scale-[0.99] transition-[background-color,scale] duration-150"
type Filter = keyof typeof filters

function AccountRow({ account, selected, onSelect }: {
  account: Account
  selected: boolean
  onSelect: (id: number) => void
}) {
  const hidden = useApp().prefs.hide_amounts
  const limit = account.credit_limit_cents
  const used = limit > 0 ? Math.max(0, account.balance_cents / limit * 100) : 0
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={() => onSelect(account.id)}
      className={cn(
        "relative isolate flex w-full min-w-0 cursor-pointer flex-col gap-2 rounded-[var(--radius-slot)] p-2.5 text-left",
        "focus-visible:ring-2 focus-visible:ring-[var(--accent)]",
        accountFeedback,
        account.is_archived && "opacity-65",
      )}
    >
      {selected && (
        <motion.span
          aria-hidden layoutId="accounts-active-pill"
          transition={{ type: "spring", stiffness: 500, damping: 38 }}
          className="pointer-events-none absolute inset-0 -z-10 rounded-[inherit] bg-[var(--card)] ring-1 ring-[var(--edge-strong)] shadow-[var(--shadow-card)]"
        >
          <span className="absolute inset-y-3 left-0 w-[2.5px] rounded-full bg-[var(--accent)]" />
        </motion.span>
      )}
      <span className="flex w-full items-center gap-2.5">
        <EntityIcon name={account.icon} size="md" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold text-[var(--ink)]">{account.name}</span>
          <span className="mt-1 block text-xs text-[var(--muted)]">
            {accountKindLabels[account.type] ?? account.type}{account.is_archived && " · 已归档"}
          </span>
        </span>
        <MoneyText value={account.balance_cents} className="max-w-[55%] text-right text-sm wrap-anywhere" />
      </span>
      {account.type === "credit" && limit > 0 && (
        <span className="grid w-full gap-1.5">
          <span aria-hidden className="h-[3px] overflow-hidden rounded-full bg-[var(--slot-hover)]">
            <span className="block h-full rounded-full bg-[var(--accent)]" style={{ width: `${hidden ? 0 : Math.min(100, used)}%` }} />
          </span>
          <span className="flex flex-wrap justify-between gap-1 text-xs tabular-nums text-[var(--muted)]">
            <span>已用 {hidden ? "••" : `${Math.round(used)}%`}</span>
            <span>可用 <MoneyText value={Math.max(0, limit - account.balance_cents)} /></span>
          </span>
        </span>
      )}
    </button>
  )
}

export function AccountSidebarList({
  mode, onOverview, netWorth, accounts, activeAccountId, onSelectAccount, onFilterSelect = onSelectAccount,
  includeArchived, onIncludeArchivedChange, dimmed,
}: {
  mode: "overview" | "detail"
  onOverview: () => void
  netWorth?: NetWorthSummary
  accounts: Account[]
  activeAccountId?: number
  onSelectAccount: (id: number) => void
  onFilterSelect?: (id: number) => void
  includeArchived: boolean
  onIncludeArchivedChange: (value: boolean) => void
  dimmed?: boolean
}) {
  const [filter, setFilter] = useState<Filter>("all")
  const groups = [
    { key: "assets", title: "资产账户", rows: accounts.filter(a => !isLiabilityType(a.type)) },
    { key: "liabilities", title: "信用与负债", rows: accounts.filter(a => isLiabilityType(a.type)) },
  ].filter(group => group.rows.length)
  const mixed = groups.length === 2
  const activeGroup = mode === "overview" ? undefined : groups.find(g => g.rows.some(a => a.id === activeAccountId))?.key
  const [previousGroup, setPreviousGroup] = useState(activeGroup)
  if (previousGroup !== activeGroup) {
    setPreviousGroup(activeGroup)
    if (filter !== activeGroup) setFilter("all")
  }
  const visible = mixed ? filter : "all"
  function changeFilter(next: Filter) {
    setFilter(next)
    const group = groups.find(g => g.key === next)
    if (group && group.key !== activeGroup) onFilterSelect(group.rows[0].id)
  }

  return (
    <aside className="flex min-w-0 flex-col gap-3 border-b border-[var(--edge)] bg-[var(--bg)]/40 p-4 lg:border-r lg:border-b-0">
      <button type="button" aria-pressed={mode === "overview"} onClick={onOverview}
        className={cn(
          accountFeedback,
          "grid cursor-pointer gap-1 rounded-[var(--radius-slot)] p-2.5 text-left",
          "aria-pressed:bg-[var(--card)] aria-pressed:ring-1 aria-pressed:ring-[var(--edge-strong)]",
        )}>
        <span className="flex items-center justify-between text-sm font-medium">
          净资产 <DebtRatio netWorth={netWorth} />
        </span>
        <MoneyText value={netWorth?.net_assets_cents ?? 0} className="text-xl wrap-anywhere" />
      </button>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {mixed && <SegmentedControl items={filters} value={visible} onChange={changeFilter} className="[&>button]:px-2" />}
        <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-[var(--muted)]">
          含归档
          <Switch checked={includeArchived} onCheckedChange={onIncludeArchivedChange} aria-label="包含归档账户" />
        </label>
      </div>
      <div role="group" aria-label="账户列表" className={cn("grid gap-5 transition-opacity", dimmed && "opacity-70")}>
        {groups.filter(group => visible === "all" || group.key === visible).map(group => (
          <section key={group.key} className="min-w-0">
            <h3 className="mb-2 flex flex-wrap items-baseline justify-between px-2.5 gap-2 text-xs font-medium text-[var(--muted)]">
              {group.title}
              <MoneyText value={group.rows.reduce((sum, a) => sum + a.balance_cents, 0)} />
            </h3>
            <div className="grid gap-1">
              {group.rows.map(account => (
                <AccountRow key={account.id} account={account} selected={mode === "detail" && activeAccountId === account.id} onSelect={onSelectAccount} />
              ))}
            </div>
          </section>
        ))}
      </div>
    </aside>
  )
}
