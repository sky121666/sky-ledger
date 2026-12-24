import { useState } from "react"
import { CalendarDays, RotateCcw, SlidersHorizontal, X } from "lucide-react"
import { SearchPillInput } from "@/components/bento"
import { Button, MonthPicker } from "@/components/ui"
import { monthISO, txTypeLabels } from "@/core"
import type { Account, Category, Tag } from "@/types/api"
import { hasActiveFilters, type LedgerFilters } from "./api"
import { LedgerCalendarPanel } from "./LedgerCalendarPanel"
import { LedgerAdvancedFilters } from "./LedgerAdvancedFilters"

export function LedgerFilterBar({
  filters, hideMonthPicker,
  amountLabel = "金额区间",
  accounts,
  categories,
  tags,
  onChange,
  onReset,
  onQuickAddDate,
  selectionMode,
  onToggleSelection,
}: {
  filters: LedgerFilters
  hideMonthPicker?: boolean
  amountLabel?: string
  accounts: Account[]
  categories: Category[]
  tags: Tag[]
  onChange: (patch: Partial<LedgerFilters>) => void
  selectionMode: boolean
  onToggleSelection: () => void
  onQuickAddDate?: (date: string) => void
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
  const [calendarOpen, setCalendarOpen] = useState(false)
  const selectedDate = filters.start && filters.start === filters.end ? filters.start : ""
  const calendarMonth = filters.month || (selectedDate ? selectedDate.slice(0, 7) : defaultMonth)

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
        </div>
        {((!hideMonthPicker && !isAllTime) || active || selectionMode) && (
          <div className="mt-2 flex flex-wrap items-center gap-1.5 md:contents">
            {!hideMonthPicker && !isAllTime && <MonthPicker value={calendarMonth} className="whitespace-nowrap max-md:gap-1 max-md:px-2 md:order-2"
              onChange={(month) => onChange({ month, start: "", end: "" })} />}
            {active && (
              <Button variant="ghost" size="sm" onClick={onReset}
                className="rounded-[var(--radius-chip)] max-md:h-10 max-md:gap-1 max-md:px-1 md:order-7">
                <RotateCcw size={13} />
                <span>重置</span>
              </Button>
            )}
            {selectionMode && (
              <Button variant="accent" size="sm" aria-pressed={selectionMode} onClick={onToggleSelection}
                className="rounded-[var(--radius-chip)] max-md:h-10 md:order-8 md:ml-auto md:h-9">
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
            isAllTime={isAllTime} onAllTime={() => {
              if (!isAllTime) setCalendarOpen(false)
              onChange({ month: isAllTime ? defaultMonth : "", start: "", end: "" })
            }} />
        </div>
      </div>
      <div className="collapse-grid motion-reduce:transition-none" data-open={calendarOpen} inert={!calendarOpen} aria-hidden={!calendarOpen}>
        <div className="collapse-grid-inner">
          <div className="pt-2.5">
            <LedgerCalendarPanel open={calendarOpen} month={calendarMonth} selectedDate={selectedDate}
              onQuickAddDate={onQuickAddDate}
              onSelectDate={(date) => onChange(date ? { start: date, end: date, month: "" } : { start: "", end: "", month: calendarMonth })} />
          </div>
        </div>
      </div>
    </div>
  )
}
