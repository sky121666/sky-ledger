import { useMemo, useState } from "react"
import { ChevronDown } from "lucide-react"
import { EntityIcon, resolveSemanticColor } from "@/components/bento"
import { Button } from "@/components/ui"
import { cn } from "@/lib/utils"
import type { Account, Category, TxType } from "@/types/api"

const feedback = "border border-transparent motion-safe:transition-colors data-[highlighted=true]:bg-[var(--accent)]/25 motion-reduce:transition-none"
const COLLAPSED_CATEGORY_LIMIT = 8

export function CategoryIconGrid({
  categories,
  highlighted,
  selectedId,
  onSelect,
}: {
  categories: Category[]
  highlighted?: boolean
  selectedId: number | null
  onSelect: (id: number) => void
}) {
  const [expanded, setExpanded] = useState(false)
  const hasMore = categories.length > COLLAPSED_CATEGORY_LIMIT
  const visibleCategories = useMemo(() => {
    if (!hasMore || expanded) return categories
    const base = categories.slice(0, COLLAPSED_CATEGORY_LIMIT)
    if (selectedId == null || base.some((cat) => cat.id === selectedId)) return base
    const selected = categories.find((cat) => cat.id === selectedId)
    if (!selected) return base
    return [...base.slice(0, COLLAPSED_CATEGORY_LIMIT - 1), selected]
  }, [categories, hasMore, expanded, selectedId])

  if (!categories.length) return null
  return (
    <div className="grid min-w-0 gap-1">
      <div role="group" aria-label="分类" className="min-w-0">
        {/* 默认显示两行 8 个分类（每行 68px、行距 6px），避免多分类挤掉日期/备注/键盘。 */}
        <div
          className={cn(
            "grid min-w-0 grid-cols-4 gap-1.5 bg-[var(--card)] p-px",
            expanded
              ? "max-h-56 overflow-y-auto overscroll-contain md:max-h-none md:overflow-visible"
              : "auto-rows-[4.25rem] md:auto-rows-auto",
          )}
        >
          {visibleCategories.map((cat) => {
            const active = selectedId === cat.id
            return (
              <Button
                key={cat.id}
                aria-pressed={active}
                data-highlighted={active && highlighted}
                size="sm"
                variant={null}
                onClick={() => onSelect(cat.id)}
                className={cn(
                  "h-auto min-w-0 flex-col gap-1 rounded-[var(--radius-slot)] px-1 py-[5px] text-[12px] font-medium md:gap-1.5 md:py-2",
                  feedback,
                  active
                    ? "bg-[var(--accent-soft)] text-[var(--accent-ink)] border-[var(--accent)]/35 [@media(hover:hover)]:hover:bg-[var(--accent)]/15"
                    : "bg-transparent text-[var(--ink-secondary)] [@media(hover:hover)]:hover:bg-[var(--slot)]/70 [@media(hover:hover)]:hover:text-[var(--ink)]",
                )}
              >
                <EntityIcon
                  name={cat.icon}
                  color={cat.color}
                  hint={!cat.icon || cat.icon === "tag" ? cat.name : undefined}
                  size="sm"
                  className={cn(active && "ring-1 ring-[var(--accent)]/30")}
                />
                <span className="block w-full min-w-0 shrink-0 truncate leading-5">{cat.name}</span>
              </Button>
            )
          })}
        </div>
      </div>
      {hasMore && (
        <div className="flex justify-center">
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded((prev) => !prev)}
            className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-[var(--radius-chip)] px-2.5 text-[11.5px] font-medium text-[var(--muted)] outline-none motion-safe:transition-colors focus-visible:ring-2 focus-visible:ring-[var(--accent)] [@media(hover:hover)]:hover:bg-[var(--slot)] [@media(hover:hover)]:hover:text-[var(--ink)]"
          >
            <span>{expanded ? "收起" : `更多 (+${categories.length - COLLAPSED_CATEGORY_LIMIT})`}</span>
            <ChevronDown size={13} className={cn("motion-safe:transition-transform", expanded && "rotate-180")} aria-hidden />
          </button>
        </div>
      )}
    </div>
  )
}

export function AccountChips({
  label,
  accounts,
  highlighted,
  selectedId,
  onSelect,
  disabledId,
}: {
  label: string
  accounts: Account[]
  highlighted?: boolean
  selectedId: number | null
  onSelect: (id: number) => void
  disabledId?: number | null
}) {
  return (
    <div role="group" aria-label={label} className="grid min-w-0 gap-1.5">
      {label.startsWith("转") && (
        <span className="text-[11px] font-medium text-[var(--muted)]">
          <span aria-hidden="true">{label}</span>
          <span className="sr-only">{label} · {accounts.find((item) => item.id === selectedId)?.name || "请选择"}</span>
        </span>
      )}
      <div data-vaul-no-drag className="flex gap-1.5 overflow-x-auto overscroll-contain bg-[var(--card)] pb-0.5 [scrollbar-width:none] md:flex-wrap md:overflow-visible md:pb-0">
        {accounts.map((acc) => {
          const active = selectedId === acc.id
          return (
            <Button
              key={acc.id}
              aria-pressed={active}
              data-highlighted={active && highlighted}
              variant={null}
              size="sm"
              disabled={disabledId === acc.id}
              onClick={() => onSelect(acc.id)}
              className={cn(
                feedback, "shrink-0 rounded-[var(--radius-chip)] px-3",
                active
                  ? "border-[var(--accent)]/35 bg-[var(--accent-soft)] text-[var(--accent-ink)] [@media(hover:hover)]:hover:bg-[var(--accent)]/15"
                  : "border-[var(--edge)] bg-[var(--card)] text-[var(--ink)] shadow-[var(--shadow-card)] [@media(hover:hover)]:hover:border-[var(--edge-strong)] [@media(hover:hover)]:hover:bg-[var(--slot)]/60",
              )}
            >
              <span aria-hidden className="size-1.5 shrink-0 rounded-full"
                style={{ background: resolveSemanticColor(acc.name, "indigo") }} />
              {acc.name}
            </Button>
          )
        })}
      </div>
    </div>
  )
}

export function QuickPickersSection({
  highlightedCategory, highlightedAccount,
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
  highlightedCategory?: boolean
  highlightedAccount?: boolean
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
          <AccountChips highlighted={highlightedAccount} label="转出账户" accounts={accounts} selectedId={accountId} onSelect={onAccountChange} />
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
          <CategoryIconGrid key={type} highlighted={highlightedCategory} categories={categories} selectedId={categoryId} onSelect={onCategoryChange} />
          <AccountChips highlighted={highlightedAccount} label={type === "expense" ? "付款账户" : "收款账户"} accounts={accounts} selectedId={accountId} onSelect={onAccountChange} />
        </>
      )}
    </>
  )
}
