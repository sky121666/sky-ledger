import { EntityIcon } from "@/components/bento"
import { Button } from "@/components/ui"
import { cn } from "@/lib/utils"
import type { Account, Category, Tag, TxType } from "@/types/api"
import { TagChipPicker } from "./QuickEntryInputs"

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
  return (
    <div className="grid grid-cols-5 gap-1.5 max-sm:grid-cols-4">
      {categories.map((cat) => {
        const active = selectedId === cat.id
        return (
          <Button
            key={cat.id}
            variant="ghost"
            onClick={() => onSelect(cat.id)}
            className={cn(
              "h-auto min-h-[70px] flex-col gap-1.5 rounded-2xl px-1 py-2 text-[11.5px] leading-tight font-medium max-md:h-auto max-md:min-h-[72px]",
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
            <span className="max-w-full truncate">{cat.name}</span>
          </Button>
        )
      })}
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
    <div className="grid gap-1.5">
      <span className="text-[12px] font-medium text-[var(--muted)]">{label}</span>
      <div className="flex flex-wrap gap-1.5">
        {accounts.map((acc) => {
          const active = selectedId === acc.id
          return (
            <Button
              key={acc.id}
              variant={active ? "accent" : "soft"}
              size="sm"
              disabled={disabledId === acc.id}
              onClick={() => onSelect(acc.id)}
              className={cn("rounded-full px-3", active && "ring-1 ring-[var(--accent)]/35")}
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
  existingTags,
  accountId,
  toAccountId,
  categoryId,
  tags,
  onAccountChange,
  onToAccountChange,
  onCategoryChange,
  onTagsChange,
}: {
  type: TxType
  accounts: Account[]
  categories: Category[]
  existingTags: Tag[]
  accountId: number | null
  toAccountId: number | null
  categoryId: number | null
  tags: string[]
  onAccountChange: (id: number) => void
  onToAccountChange: (id: number) => void
  onCategoryChange: (id: number) => void
  onTagsChange: (next: string[]) => void
}) {
  return (
    <>
      {type === "transfer" ? (
        <div className="grid gap-3">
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
          <AccountChips label="账户" accounts={accounts} selectedId={accountId} onSelect={onAccountChange} />
        </>
      )}
      <TagChipPicker existingTags={existingTags} selected={tags} onChange={onTagsChange} />
    </>
  )
}
