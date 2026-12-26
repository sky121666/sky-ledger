import { useState } from "react"
import { RotateCcw, SlidersHorizontal, X } from "lucide-react"
import { SearchPillInput } from "@/components/bento"
import { Button } from "@/components/ui"
import { monthISO, txTypeLabels } from "@/core"
import { cn } from "@/lib/utils"
import type { Account, Category, Tag } from "@/types/api"
import { hasActiveFilters, type LedgerFilters } from "./api"
import { LedgerAdvancedFilters } from "./LedgerAdvancedFilters"

const TYPE_SEGMENTS = [
  { value: "", label: "全部" },
  { value: "expense", label: "支出" },
  { value: "income", label: "收入" },
  { value: "transfer", label: "转账" },
] as const

export function LedgerFilterBar({
  filters,
  amountLabel = "金额区间",
  accounts,
  categories,
  tags,
  onChange,
  onReset,
  selectionMode,
  onToggleSelection,
}: {
  filters: LedgerFilters
  amountLabel?: string
  accounts: Account[]
  categories: Category[]
  tags: Tag[]
  onChange: (patch: Partial<LedgerFilters>) => void
  selectionMode: boolean
  onToggleSelection: () => void
  onReset: () => void
}) {
  const defaultMonth = monthISO()
  const active = hasActiveFilters(filters, defaultMonth)
  const isAllTime = !filters.month && !filters.start && !filters.end
  const { type, account_id, category_id, tag, start, end, min_amount_cents, max_amount_cents } = filters
  const chips: { label: string; clear: Partial<LedgerFilters> }[] = []
  if (isAllTime) chips.push({ label: "全部时间", clear: { month: defaultMonth } })
  if (type) chips.push({ label: `类型：${txTypeLabels[type as keyof typeof txTypeLabels] || type}`, clear: { type: "" } })
  if (account_id) chips.push({
    label: `账户：${accounts.find((a) => String(a.id) === account_id)?.name || account_id}`, clear: { account_id: "" },
  })
  if (category_id) chips.push({
    label: `分类：${categories.find((c) => String(c.id) === category_id)?.name || category_id}`, clear: { category_id: "" },
  })
  if (tag) chips.push({ label: `标签：#${tag}`, clear: { tag: "" } })
  if (start || end) chips.push({
    label: `日期：${start === end ? start : (start || "起") + " ~ " + (end || "止")}`,
    clear: { start: "", end: "", month: defaultMonth },
  })
  if (min_amount_cents || max_amount_cents) chips.push({
    label: amountLabel, clear: { min_amount_cents: "", max_amount_cents: "" },
  })
  const secondaryCount = chips.length
  const [showSecondary, setShowSecondary] = useState(false)

  return (
    <div className="mb-2.5 [&_input]:rounded-[var(--radius-slot)]">
      <div className="md:flex md:flex-wrap md:items-center md:gap-2">
        <div className="flex items-center gap-1.5 md:contents">
          <SearchPillInput value={filters.q} onChange={(q) => onChange({ q })} placeholder="搜索备注或分类"
            className="min-w-0 flex-1 md:order-1 md:w-[220px] md:flex-none lg:w-[250px]" />
          <div role="radiogroup" aria-label="交易类型筛选"
            className="hidden h-9 shrink-0 items-center gap-0.5 rounded-[var(--radius-slot)] border border-[var(--edge)] bg-[var(--slot)] p-0.5 md:order-2 md:inline-flex">
            {TYPE_SEGMENTS.map(({ value, label }) => {
              const selected = filters.type === value
              return (
                <button
                  key={value || "all"}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => onChange({ type: value })}
                  className={cn(
                    "inline-flex h-full shrink-0 cursor-pointer items-center justify-center whitespace-nowrap rounded-[calc(var(--radius-slot)-2px)] px-3 py-0 text-[12.5px] leading-snug font-medium transition-colors",
                    selected
                      ? "bg-[var(--card)] text-[var(--ink)] shadow-xs"
                      : "text-[var(--muted)] hover:text-[var(--ink)]",
                  )}
                >
                  {label}
                </button>
              )
            })}
          </div>
          <Button variant={showSecondary ? "accent" : "soft"} size="sm"
            aria-expanded={showSecondary} onClick={() => setShowSecondary((v) => !v)}
            className={`rounded-[var(--radius-slot)] max-md:h-10 md:order-6 md:h-9 ${secondaryCount > 0
              ? "max-md:min-w-10 max-md:px-2.5" : "max-md:size-10 max-md:px-0"}`}>
            <SlidersHorizontal size={16} />
            <span className="max-md:sr-only">筛选</span>
            {secondaryCount > 0 && <span className="tabular-nums">{secondaryCount}</span>}
          </Button>
        </div>
        {(active || selectionMode) && (
          <div className="mt-2 flex flex-wrap items-center gap-1.5 md:contents">
            {active && (
              <Button variant="ghost" size="sm" onClick={onReset}
                className="rounded-[var(--radius-slot)] max-md:h-10 max-md:gap-1 max-md:px-1 md:order-7">
                <RotateCcw size={13} />
                <span>重置</span>
              </Button>
            )}
            {selectionMode && (
              <Button variant="accent" size="sm" aria-pressed={selectionMode} onClick={onToggleSelection}
                className="rounded-[var(--radius-slot)] max-md:h-10 md:order-8 md:ml-auto md:h-9">
                退出批量
              </Button>
            )}
          </div>
        )}
      </div>
      {!showSecondary && secondaryCount > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {chips.map(({ label, clear }) => (
            <button type="button" key={label} aria-label={`清除${label}`} onClick={() => onChange(clear)}
              className="inline-flex min-h-7 max-w-full cursor-pointer items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2.5 text-xs text-[var(--accent-ink)] hover:bg-[var(--slot-hover)]">
              <span className="truncate">{label}</span>
              <X size={13} strokeWidth={1.75} className="shrink-0" />
            </button>
          ))}
        </div>
      )}

      <div className="collapse-grid motion-reduce:transition-none" data-open={showSecondary} inert={!showSecondary} aria-hidden={!showSecondary}>
        <div className="collapse-grid-inner">
          <LedgerAdvancedFilters filters={filters} accounts={accounts} categories={categories} tags={tags} onChange={onChange}
            isAllTime={isAllTime} onAllTime={() => onChange({ month: isAllTime ? defaultMonth : "", start: "", end: "" })} />
        </div>
      </div>
    </div>
  )
}
