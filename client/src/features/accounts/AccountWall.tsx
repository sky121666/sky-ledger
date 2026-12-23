import { useState } from "react"
import { accountKindLabels, cn, useApp } from "@/core"
import { BentoCard, EntityIcon, MoneyText } from "@/components/bento"
import { EmptyState, SegmentedControl, Switch } from "@/components/ui"
import type { Account } from "@/types/api"
import { isLiabilityType } from "./api"

const filters = { all: "全部", assets: "资产", liabilities: "负债" }
type Filter = keyof typeof filters

function WalletCard({ account, selected, onSelect }: {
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
        "flex min-w-0 cursor-pointer flex-col justify-center gap-3 rounded-[var(--radius-slot)] p-3 text-left outline-none motion-safe:transition-colors",
        "focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2",
        selected
          ? "bg-[var(--card)] ring-[1.5px] ring-[var(--accent)] shadow-[var(--shadow-key)]"
          : "bg-[var(--slot)]/60 hover:bg-[var(--slot)]",
        account.is_archived && "opacity-65",
      )}
    >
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
          <span aria-hidden className="h-1 overflow-hidden rounded-full bg-[var(--slot-hover)]">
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

export function AccountWall({
  accounts, activeAccountId, onSelectAccount, includeArchived, onIncludeArchivedChange, dimmed,
}: {
  accounts: Account[]
  activeAccountId?: number
  onSelectAccount: (id: number) => void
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
  const activeGroup = groups.find(g => g.rows.some(a => a.id === activeAccountId))?.key
  const [previousGroup, setPreviousGroup] = useState(activeGroup)
  if (previousGroup !== activeGroup) {
    setPreviousGroup(activeGroup)
    if (filter !== activeGroup) setFilter("all")
  }
  const visible = mixed ? filter : "all"
  function changeFilter(next: Filter) {
    setFilter(next)
    const group = groups.find(g => g.key === next)
    if (group && !group.rows.some(a => a.id === activeAccountId)) onSelectAccount(group.rows[0].id)
  }

  return (
    <BentoCard span={12} title="我的账户" className="[&>div:first-child]:flex-wrap" action={
      <div className="flex flex-wrap items-center justify-end gap-3">
        {mixed && <SegmentedControl items={filters} value={visible} onChange={changeFilter} className="[&>button]:px-2" />}
        <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-[var(--muted)]">
          含归档
          <Switch checked={includeArchived} onCheckedChange={onIncludeArchivedChange} aria-label="包含归档账户" />
        </label>
      </div>
    }>
      {!accounts.length && <EmptyState kind="first-use" size="card" title="暂无账户" className="py-10" />}
      <div role="group" aria-label="账户列表" className={cn("grid gap-5 transition-opacity", dimmed && "opacity-70")}>
        {groups.filter(group => visible === "all" || group.key === visible).map(group => (
          <section key={group.key} className="min-w-0">
            {mixed && visible === "all" && (
              <h3 className="mb-2 flex items-baseline gap-2 text-xs font-medium text-[var(--muted)]">
                {group.title}
                <MoneyText value={group.rows.reduce((sum, a) => sum + a.balance_cents, 0)} />
              </h3>
            )}
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {group.rows.map(account => (
                <WalletCard key={account.id} account={account} selected={activeAccountId === account.id} onSelect={onSelectAccount} />
              ))}
            </div>
          </section>
        ))}
      </div>
    </BentoCard>
  )
}
