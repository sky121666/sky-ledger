import { useState } from "react"
import { RotateCcw, SlidersHorizontal } from "lucide-react"
import { FilterChip, SearchPillInput } from "@/components/bento"
import { Button, MonthPicker } from "@/components/ui"
import { monthISO, txTypeLabels } from "@/core"
import type { Account, Category, Tag } from "@/types/api"
import { hasActiveFilters, type LedgerFilters } from "./api"
import { LedgerAdvancedFilters, OptionList } from "./LedgerAdvancedFilters"

export function LedgerFilterBar({
  filters,
  accounts,
  categories,
  tags,
  onChange,
  onReset,
  selectionMode,
  onToggleSelection,
}: {
  filters: LedgerFilters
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
  const secondaryCount = [
    filters.account_id,
    filters.category_id,
    filters.tag,
    filters.start || filters.end,
    filters.min_amount_cents || filters.max_amount_cents,
  ].filter(Boolean).length
  const [showSecondary, setShowSecondary] = useState(secondaryCount > 0)

  const typeLabel = filters.type ? txTypeLabels[filters.type as keyof typeof txTypeLabels] || "类型" : "类型"

  return (
    <div className="mb-4 [&_input]:rounded-[var(--radius-slot)]">
      <div className="flex flex-wrap items-center gap-2">
        <SearchPillInput
          value={filters.q}
          onChange={(q) => onChange({ q })}
          placeholder="搜索备注或分类"
          className="max-w-[260px] max-sm:max-w-full"
        />
        <MonthPicker
          value={filters.month || defaultMonth}
          onChange={(month) => onChange({ month, start: "", end: "" })}
        />
        <Button
          variant={isAllTime ? "accent" : "soft"}
          size="sm"
          aria-pressed={isAllTime}
          onClick={() => onChange({ month: isAllTime ? defaultMonth : "", start: "", end: "" })}
          className="h-9 rounded-[var(--radius-chip)] px-3 text-[13px] max-md:h-10"
        >
          全部时间
        </Button>
        <div className="contents [&>button]:rounded-[var(--radius-chip)] [&>button]:border-transparent">
          <FilterChip label={typeLabel} active={Boolean(filters.type)} onClear={() => onChange({ type: "" })}>
            {(close) => (
              <OptionList
                value={filters.type}
                onSelect={(type) => {
                  onChange({ type })
                  close()
                }}
                options={[
                  { value: "", label: "全部类型" },
                  { value: "expense", label: "支出" },
                  { value: "income", label: "收入" },
                  { value: "transfer", label: "转账" },
                ]}
              />
            )}
          </FilterChip>
        </div>
        <Button
          variant={showSecondary ? "accent" : "soft"}
          size="sm"
          aria-expanded={showSecondary}
          onClick={() => setShowSecondary((v) => !v)}
          className="h-9 rounded-[var(--radius-chip)] px-3 text-[13px] max-md:h-10"
        >
          <SlidersHorizontal size={13} />
          <span>筛选{secondaryCount > 0 ? ` · ${secondaryCount}` : ""}</span>
        </Button>
        {active && (
          <Button variant="ghost" size="sm" onClick={onReset} className="rounded-[var(--radius-chip)]">
            <RotateCcw size={13} />
            <span>重置</span>
          </Button>
        )}
        <Button variant={selectionMode ? "accent" : "soft"} size="sm" aria-pressed={selectionMode}
          className="ml-auto h-9 rounded-[var(--radius-chip)] max-md:h-10" onClick={onToggleSelection}>
          批量选择
        </Button>
      </div>

      <div className="collapse-grid motion-reduce:transition-none" data-open={showSecondary} inert={!showSecondary} aria-hidden={!showSecondary}>
        <div className="collapse-grid-inner">
          <LedgerAdvancedFilters filters={filters} accounts={accounts} categories={categories} tags={tags} onChange={onChange} />
        </div>
      </div>
    </div>
  )
}
