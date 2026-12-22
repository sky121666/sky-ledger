import { EntityIcon } from "@/components/bento"
import { Button } from "@/components/ui"
import { cn } from "@/lib/utils"
import type { Account, Category, TxType } from "@/types/api"

export function CategoryIconGrid({
  categories,
  selectedId,
  onSelect,
}: {
  categories: Category[]
  selectedId: number | null
  onSelect: (id: number) => void
}) {
  if (!categories.length) return null
  const selected = categories.find((item) => item.id === selectedId)
  return (
    <div role="group" aria-label="分类" className="grid min-w-0 gap-1.5">
      <span className="truncate text-[12px] font-medium text-[var(--muted)]">分类 · {selected?.name || "未分类"}</span>
      {/* 两行各 68px（图标 32、间距 4、文字 20、内边距 12），另留 6px 行距和上下各 1px 选中环。 */}
      <div className="grid max-h-36 min-w-0 auto-rows-[4.25rem] grid-cols-4 gap-1.5 overflow-y-auto overscroll-contain p-px md:max-h-none md:auto-rows-auto md:grid-cols-5 md:overflow-visible">
        {categories.map((cat) => {
          const active = selectedId === cat.id
          return (
            <Button
              key={cat.id}
              aria-pressed={active}
              size="sm"
              variant="ghost"
              onClick={() => onSelect(cat.id)}
              className={cn(
                "h-auto min-w-0 flex-col gap-1 rounded-xl px-1 py-1.5 text-[12px] font-medium md:gap-1.5 md:rounded-2xl md:py-2",
                active
                  ? "bg-[var(--accent-soft)] text-[var(--accent-ink)] ring-1 ring-[var(--accent)]/40 hover:bg-[var(--accent-soft)] hover:text-[var(--accent-ink)]"
                  : "bg-[var(--slot)]/60 text-[var(--ink-secondary)] hover:bg-[var(--slot)]",
              )}
            >
              <EntityIcon
                name={cat.icon}
                size="sm"
                className={cn(active ? "bg-[var(--card)] text-[var(--accent-ink)]" : "bg-[var(--card)]/75")}
              />
              <span className="block w-full min-w-0 shrink-0 truncate leading-5">{cat.name}</span>
            </Button>
          )
        })}
      </div>
    </div>
  )
}

export function AccountChips({
  label,
  accounts,
  selectedId,
  onSelect,
  disabledId,
}: {
  label: string
  accounts: Account[]
  selectedId: number | null
  onSelect: (id: number) => void
  disabledId?: number | null
}) {
  return (
    <div role="group" aria-label={label} className="grid min-w-0 gap-1.5">
      <span className="truncate text-[12px] font-medium text-[var(--muted)]">
        {label} · {accounts.find((item) => item.id === selectedId)?.name || "请选择"}
      </span>
      <div className="flex gap-1.5 overflow-x-auto overscroll-contain pb-0.5 [scrollbar-width:none] md:flex-wrap md:overflow-visible md:pb-0">
        {accounts.map((acc) => {
          const active = selectedId === acc.id
          return (
            <Button
              key={acc.id}
              aria-pressed={active}
              variant={active ? "accent" : "soft"}
              size="sm"
              disabled={disabledId === acc.id}
              onClick={() => onSelect(acc.id)}
              className={cn("shrink-0 rounded-full px-3", active && "ring-1 ring-[var(--accent)]/35")}
            >
              {acc.name}
            </Button>
          )
        })}
      </div>
    </div>
  )
}

export function QuickPickersSection({
  type,
  accounts,
  categories,
  accountId,
  toAccountId,
  categoryId,
  onAccountChange,
  onToAccountChange,
  onCategoryChange,
}: {
  type: TxType
  accounts: Account[]
  categories: Category[]
  accountId: number | null
  toAccountId: number | null
  categoryId: number | null
  onAccountChange: (id: number) => void
  onToAccountChange: (id: number) => void
  onCategoryChange: (id: number) => void
}) {
  return (
    <>
      {type === "transfer" ? (
        <div className="grid min-w-0 gap-3">
          <AccountChips label="转出账户" accounts={accounts} selectedId={accountId} onSelect={onAccountChange} />
          <AccountChips
            label="转入账户"
            accounts={accounts}
            selectedId={toAccountId}
            onSelect={onToAccountChange}
            disabledId={accountId}
          />
        </div>
      ) : (
        <>
          <CategoryIconGrid categories={categories} selectedId={categoryId} onSelect={onCategoryChange} />
          <AccountChips label={type === "expense" ? "付款账户" : "收款账户"} accounts={accounts} selectedId={accountId} onSelect={onAccountChange} />
        </>
      )}
    </>
  )
}
