import { useState } from "react"
import { RotateCcw, SlidersHorizontal } from "lucide-react"
import { FilterChip, SearchPillInput } from "@/components/bento"
import { Button, DatePicker, Input, MonthPicker } from "@/components/ui"
import { monthISO, txTypeLabels } from "@/core"
import type { Account, Category, Tag } from "@/types/api"
import { hasActiveFilters, type LedgerFilters } from "./api"
import { LedgerAmountFilterChip } from "./LedgerAmountFilterChip"

function OptionList({
  value,
  options,
  onSelect,
}: {
  value: string
  options: Array<{ value: string; label: string }>
  onSelect: (v: string) => void
}) {
  return (
    <div className="grid max-h-[240px] gap-1 overflow-y-auto">
      {options.map((opt) => (
        <Button
          key={opt.value || "all"}
          variant={value === opt.value ? "accent" : "ghost"}
          size="sm"
          onClick={() => onSelect(opt.value)}
          className="justify-start rounded-xl px-2.5"
        >
          <span className="truncate">{opt.label}</span>
        </Button>
      ))}
    </div>
  )
}

export function LedgerFilterBar({
  filters,
  accounts,
  categories,
  tags,
  onChange,
  onReset,
}: {
  filters: LedgerFilters
  accounts: Account[]
  categories: Category[]
  tags: Tag[]
  onChange: (patch: Partial<LedgerFilters>) => void
  onReset: () => void
}) {
  const [moreOpen, setMoreOpen] = useState(false)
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
  const showSecondary = moreOpen || secondaryCount > 0

  const typeLabel = filters.type ? txTypeLabels[filters.type as keyof typeof txTypeLabels] || "类型" : "类型"
  const accountLabel = accounts.find((a) => String(a.id) === filters.account_id)?.name || "账户"
  const catLabel = categories.find((c) => String(c.id) === filters.category_id)?.name || "分类"
  const tagLabel = filters.tag ? `#${filters.tag}` : "标签"
  const dateLabel = filters.start || filters.end ? `${filters.start || "起"} ~ ${filters.end || "止"}` : "日期"

  return (
    <div className="mb-4 flex flex-col gap-2">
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
          className="h-9 rounded-full px-3 text-[13px] max-md:h-10"
        >
          全部时间
        </Button>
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
        <Button
          variant={showSecondary ? "accent" : "soft"}
          size="sm"
          aria-expanded={showSecondary}
          onClick={() => setMoreOpen((v) => !v)}
          className="h-9 rounded-full px-3 text-[13px] max-md:h-10"
        >
          <SlidersHorizontal size={13} />
          <span>筛选{secondaryCount > 0 ? ` · ${secondaryCount}` : ""}</span>
        </Button>
        {active && (
          <Button variant="ghost" size="sm" onClick={onReset} className="rounded-full">
            <RotateCcw size={13} />
            <span>重置</span>
          </Button>
        )}
      </div>

      {showSecondary && (
        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          <FilterChip label={accountLabel} active={Boolean(filters.account_id)} onClear={() => onChange({ account_id: "" })}>
            {(close) => (
              <OptionList
                value={filters.account_id}
                onSelect={(account_id) => {
                  onChange({ account_id })
                  close()
                }}
                options={[
                  { value: "", label: "全部账户" },
                  ...accounts.map((a) => ({ value: String(a.id), label: a.name })),
                ]}
              />
            )}
          </FilterChip>
          <FilterChip label={catLabel} active={Boolean(filters.category_id)} onClear={() => onChange({ category_id: "" })}>
            {(close) => (
              <OptionList
                value={filters.category_id}
                onSelect={(category_id) => {
                  onChange({ category_id })
                  close()
                }}
                options={[
                  { value: "", label: "全部分类" },
                  ...categories.map((c) => ({ value: String(c.id), label: c.name })),
                ]}
              />
            )}
          </FilterChip>
          <FilterChip label={tagLabel} active={Boolean(filters.tag)} onClear={() => onChange({ tag: "" })}>
            {(close) => (
              <div className="grid gap-2">
                <Input
                  value={filters.tag}
                  onChange={(e) => onChange({ tag: e.target.value })}
                  placeholder="输入标签名"
                  className="h-9 text-[13px]"
                />
                {tags.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {tags.slice(0, 12).map((t) => (
                      <Button
                        key={t.id}
                        variant={filters.tag === t.name ? "accent" : "soft"}
                        size="sm"
                        onClick={() => {
                          onChange({ tag: filters.tag === t.name ? "" : t.name })
                          close()
                        }}
                        className="h-7 rounded-full px-2.5 text-[12px]"
                      >
                        #{t.name}
                      </Button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </FilterChip>
          <FilterChip label={dateLabel} active={Boolean(filters.start || filters.end)} onClear={() => onChange({ start: "", end: "", month: defaultMonth })}>
            <div className="grid gap-2">
              <DatePicker value={filters.start} onChange={(start) => onChange({ start, month: "" })} placeholder="开始日期" allowClear />
              <DatePicker value={filters.end} onChange={(end) => onChange({ end, month: "" })} placeholder="结束日期" allowClear />
            </div>
          </FilterChip>
          <LedgerAmountFilterChip
            minCents={filters.min_amount_cents}
            maxCents={filters.max_amount_cents}
            onApply={(min_amount_cents, max_amount_cents) => onChange({ min_amount_cents, max_amount_cents })}
          />
        </div>
      )}
    </div>
  )
}
