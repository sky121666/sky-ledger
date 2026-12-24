import { useState } from "react"
import { CalendarDays, ListChecks, RotateCcw, SlidersHorizontal } from "lucide-react"
import { FilterChip, SearchPillInput } from "@/components/bento"
import { Button, MonthPicker } from "@/components/ui"
import { monthISO, txTypeLabels } from "@/core"
import type { Account, Category, Tag } from "@/types/api"
import { hasActiveFilters, type LedgerFilters } from "./api"
import { LedgerCalendarPanel } from "./LedgerCalendarPanel"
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

  const [calendarOpen, setCalendarOpen] = useState(false)
  const selectedDate = filters.start && filters.start === filters.end ? filters.start : ""
  const calendarMonth = filters.month || (selectedDate ? selectedDate.slice(0, 7) : defaultMonth)
  const typeLabel = filters.type ? txTypeLabels[filters.type as keyof typeof txTypeLabels] || "类型" : "类型"

  return (
    <div className="mb-4 [&_input]:rounded-[var(--radius-slot)]">
      <div className="md:flex md:flex-wrap md:items-center md:gap-2 md:max-lg:gap-1 md:max-lg:[&>div>button]:px-1.5 md:max-lg:[&>div>button]:gap-1">
        <div className="flex items-center gap-1.5 md:contents">
          <SearchPillInput value={filters.q} onChange={(q) => onChange({ q })} placeholder="搜索备注或分类"
            className="min-w-0 flex-1 md:order-1 md:w-[240px] md:flex-none md:max-w-[260px] md:max-lg:w-[clamp(150px,calc(100vw-620px),240px)]" />
          <Button variant={calendarOpen || selectedDate ? "accent" : "soft"} size="sm"
            aria-expanded={calendarOpen} onClick={() => setCalendarOpen((v) => !v)}
            className="rounded-[var(--radius-chip)] max-md:size-10 max-md:px-0 md:order-5 md:h-9">
            <CalendarDays size={16} />
            <span className="max-md:sr-only">日历</span>
          </Button>
          <Button variant={showSecondary ? "accent" : "soft"} size="sm"
            aria-expanded={showSecondary} onClick={() => setShowSecondary((v) => !v)}
            className={`rounded-[var(--radius-chip)] max-md:h-10 md:order-6 md:h-9 ${secondaryCount > 0
              ? "max-md:min-w-10 max-md:px-2.5" : "max-md:size-10 max-md:px-0"}`}>
            <SlidersHorizontal size={16} />
            <span className="max-md:sr-only">筛选</span>
            {secondaryCount > 0 && <span className="tabular-nums">{secondaryCount}</span>}
          </Button>
          <Button variant={selectionMode ? "accent" : "soft"} size="sm" aria-pressed={selectionMode}
            className="rounded-[var(--radius-chip)] max-md:size-10 max-md:px-0 md:order-8 md:ml-auto md:h-9"
            onClick={onToggleSelection}>
            <ListChecks size={17} className="md:hidden" />
            <span className="max-md:sr-only">批量选择</span>
          </Button>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-1.5 md:contents">
          <MonthPicker value={calendarMonth} className="whitespace-nowrap max-md:gap-1 max-md:px-2 md:order-2"
            onChange={(month) => onChange({ month, start: "", end: "" })} />
          <Button variant={isAllTime ? "accent" : "soft"} size="sm" aria-pressed={isAllTime}
            onClick={() => {
              if (!isAllTime) setCalendarOpen(false)
              onChange({ month: isAllTime ? defaultMonth : "", start: "", end: "" })
            }}
            className="h-9 rounded-[var(--radius-chip)] text-[13px] max-md:h-10 max-md:px-2 md:order-3">
            全部时间
          </Button>
          <div className="md:order-4 [&>button]:rounded-[var(--radius-chip)] [&>button]:border-transparent max-md:[&>button]:px-2">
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
          {active && (
            <Button variant="ghost" size="sm" onClick={onReset}
              className="rounded-[var(--radius-chip)] max-md:h-10 max-md:gap-1 max-md:px-1 md:order-7">
              <RotateCcw size={13} />
              <span>重置</span>
            </Button>
          )}
        </div>
      </div>

      <div className="collapse-grid motion-reduce:transition-none" data-open={showSecondary} inert={!showSecondary} aria-hidden={!showSecondary}>
        <div className="collapse-grid-inner">
          <LedgerAdvancedFilters filters={filters} accounts={accounts} categories={categories} tags={tags} onChange={onChange} />
        </div>
      </div>
      <div className="collapse-grid motion-reduce:transition-none" data-open={calendarOpen} inert={!calendarOpen} aria-hidden={!calendarOpen}>
        <div className="collapse-grid-inner">
          <div className="pt-2.5">
            <LedgerCalendarPanel open={calendarOpen} month={calendarMonth} selectedDate={selectedDate}
              onSelectDate={(date) => onChange(date ? { start: date, end: date, month: "" } : { start: "", end: "", month: calendarMonth })} />
          </div>
        </div>
      </div>
    </div>
  )
}
